import type { Context } from "@netlify/functions";
import {
  addAudit,
  canAccessProject,
  canEditProject,
  canViewCredentials,
  ensureProjectAccess,
  getAssignableUsers,
  getScopedFilterUsers,
  requireSuperAdmin
} from "../auth.js";
import { decryptCipherParts, encryptSecret } from "../crypto.js";
import { db, withTransaction } from "../db.js";
import {
  businessTodayMidnightMs,
  daysBetweenIsoAndToday,
  extractDomainFromUrl,
  getBool,
  getClientIp,
  getStr,
  isUuid,
  jsonResponse,
  readJsonBody,
  toIsoDateOnly,
  toIsoTimestamp,
  VALID_STATUSES,
  validateOptionalDate,
  validateOptionalHttpUrl
} from "../http.js";
import {
  AttachmentRow,
  AuthContext,
  CommentRow,
  CredentialRow,
  ExpirySummary,
  HostingInfoRow,
  HttpError,
  ProjectAccessRow,
  ProjectRow
} from "../types.js";
import { toSafeCredentialDto } from "./credentials.js";

export { businessTodayMidnightMs, daysBetweenIsoAndToday };

export function evaluateProjectExpiry(hi: HostingInfoRow | null, todayMs: number): ExpirySummary {
  const res: ExpirySummary = {
    hasExpiry: false,
    hasOverdue: false,
    soonestUpcomingDays: null,
    nearestDate: "",
    nearestDaysLeft: 0,
    nearestKind: "",
    nearestKindLabel: ""
  };
  if (!hi) return res;

  const dStr = toIsoDateOnly(hi.domain_expires_at);
  if (dStr) {
    const diff = daysBetweenIsoAndToday(dStr, todayMs);
    if (diff !== null) {
      res.hasExpiry = true;
      res.nearestDate = dStr;
      res.nearestDaysLeft = diff;
      res.nearestKind = "domain";
      res.nearestKindLabel = "도메인";
      if (diff < 0) res.hasOverdue = true;
      else res.soonestUpcomingDays = diff;
    }
  }

  const hStr = toIsoDateOnly(hi.hosting_expires_at);
  if (hStr) {
    const diff = daysBetweenIsoAndToday(hStr, todayMs);
    if (diff !== null) {
      if (diff < 0) res.hasOverdue = true;
      else if (res.soonestUpcomingDays === null || diff < res.soonestUpcomingDays) {
        res.soonestUpcomingDays = diff;
      }
      if (!res.hasExpiry || diff < res.nearestDaysLeft) {
        res.hasExpiry = true;
        res.nearestDate = hStr;
        res.nearestDaysLeft = diff;
        res.nearestKind = "hosting";
        res.nearestKindLabel = "호스팅";
      }
    }
  }

  return res;
}

export function matchesAssigneeFilter(p: ProjectRow, assigneeFilter: string): boolean {
  if (!assigneeFilter || assigneeFilter === "all") return true;
  if (assigneeFilter === "unassigned") return !p.assignee_id;
  return p.assignee_id === assigneeFilter;
}

function matchesExpiryFilter(exp: ExpirySummary, expiryFilter: string, daysWindow: number): boolean {
  if (!expiryFilter || expiryFilter === "all") return true;
  if (expiryFilter === "none") return !exp.hasExpiry;
  if (!exp.hasExpiry) return false;
  if (expiryFilter === "overdue") return exp.hasOverdue;
  if (expiryFilter === "soon_7") return exp.soonestUpcomingDays !== null && exp.soonestUpcomingDays <= 7;
  if (expiryFilter === "soon_30") return exp.soonestUpcomingDays !== null && exp.soonestUpcomingDays <= 30;
  if (expiryFilter === "soon_60") return exp.soonestUpcomingDays !== null && exp.soonestUpcomingDays <= 60;
  if (expiryFilter === "soon") return exp.soonestUpcomingDays !== null && exp.soonestUpcomingDays <= daysWindow;
  if (expiryFilter === "attention") return exp.nearestDaysLeft <= daysWindow;
  return true;
}

function matchesDueFilter(p: ProjectRow, dueFilter: string, todayMs: number, daysWindow: number): boolean {
  if (!dueFilter || dueFilter === "all") return true;
  if (p.status === "completed") return false;
  const dueStr = toIsoDateOnly(p.due_date);
  if (!dueStr) return false;
  const diff = daysBetweenIsoAndToday(dueStr, todayMs);
  if (diff === null) return false;
  if (dueFilter === "overdue") return diff < 0;
  if (dueFilter === "attention") return diff <= daysWindow;
  return true;
}

export function toProjectSummaryDto(
  p: ProjectRow,
  hi: HostingInfoRow | null,
  userNameById: Map<string, string>,
  todayMs: number
): Record<string, unknown> {
  const domain = hi?.domain_name ? hi.domain_name : extractDomainFromUrl(p.website_url);
  const assigneeName = p.assignee_id ? userNameById.get(p.assignee_id) || "" : "";
  const exp = evaluateProjectExpiry(hi, todayMs);
  return {
    id: p.id,
    name: p.name,
    clientName: p.client_name,
    websiteUrl: p.website_url || "",
    domainName: domain,
    assigneeId: p.assignee_id || "",
    assigneeName,
    status: p.status,
    startDate: toIsoDateOnly(p.start_date),
    dueDate: toIsoDateOnly(p.due_date),
    isArchived: p.is_archived,
    updatedAt: toIsoTimestamp(p.updated_at),
    createdAt: toIsoTimestamp(p.created_at),
    nearestExpiryAt: exp.hasExpiry ? exp.nearestDate : "",
    nearestExpiryDays: exp.hasExpiry ? exp.nearestDaysLeft : null,
    nearestExpiryKind: exp.hasExpiry ? exp.nearestKind : "",
    nearestExpiryKindLabel: exp.hasExpiry ? exp.nearestKindLabel : ""
  };
}

export function toHostingDto(
  hi: HostingInfoRow | null,
  websiteUrl: string | null,
  todayMs: number = businessTodayMidnightMs()
): Record<string, unknown> {
  if (!hi) {
    return {
      domainName: extractDomainFromUrl(websiteUrl),
      domainRegistrar: "",
      domainExpiresAt: "",
      domainDaysLeft: null,
      hostingProvider: "",
      serverHost: "",
      hostingExpiresAt: "",
      hostingDaysLeft: null,
      hostingAdminUrl: "",
      hostingAdminId: "",
      hasHostingAdminPassword: false,
      githubRepoUrl: "",
      deployProvider: "",
      deployAdminUrl: "",
      serverNotes: "",
      hasData: false
    };
  }
  const domainExp = toIsoDateOnly(hi.domain_expires_at);
  const hostExp = toIsoDateOnly(hi.hosting_expires_at);
  const domainDaysLeft = domainExp ? daysBetweenIsoAndToday(domainExp, todayMs) : null;
  const hostingDaysLeft = hostExp ? daysBetweenIsoAndToday(hostExp, todayMs) : null;
  const hasHostingPw = Boolean(hi.hosting_admin_pw_ciphertext);
  const hasData = Boolean(
    hi.domain_name ||
      hi.domain_registrar ||
      domainExp ||
      hi.hosting_provider ||
      hi.server_host ||
      hostExp ||
      hi.hosting_admin_url ||
      hi.hosting_admin_id ||
      hasHostingPw ||
      hi.github_repo_url ||
      hi.deploy_provider ||
      hi.deploy_admin_url ||
      hi.server_notes
  );
  // NEVER include hosting password plaintext or ciphertext in DTO!
  return {
    domainName: hi.domain_name || "",
    domainRegistrar: hi.domain_registrar || "",
    domainExpiresAt: domainExp,
    domainDaysLeft,
    hostingProvider: hi.hosting_provider || "",
    serverHost: hi.server_host || "",
    hostingExpiresAt: hostExp,
    hostingDaysLeft,
    hostingAdminUrl: hi.hosting_admin_url || "",
    hostingAdminId: hi.hosting_admin_id || "",
    hasHostingAdminPassword: hasHostingPw,
    githubRepoUrl: hi.github_repo_url || "",
    deployProvider: hi.deploy_provider || "",
    deployAdminUrl: hi.deploy_admin_url || "",
    serverNotes: hi.server_notes || "",
    hasData
  };
}

interface ParsedHostingInput {
  domainName: string;
  domainRegistrar: string;
  domainExpiresAt: string | null;
  hasProviderKey: boolean;
  hostingProvider: string;
  serverHost: string;
  hostingExpiresAt: string | null;
  hostingAdminUrl: string;
  hostingAdminId: string;
  hostingAdminPassword: string;
  clearHostingAdminPassword: boolean;
  githubRepoUrl: string;
  deployProvider: string;
  deployAdminUrl: string;
  serverNotes: string;
}

function parseAndAuthorizeHostingInfo(
  body: Record<string, unknown>,
  canManageSecrets: boolean
): ParsedHostingInput | null {
  const hiMap = body.hostingInfo;
  if (!hiMap || typeof hiMap !== "object" || Array.isArray(hiMap)) return null;
  const h = hiMap as Record<string, unknown>;

  const domainName = getStr(h, "domainName").trim();
  const domainRegistrar = getStr(h, "domainRegistrar").trim();
  const domainExpiresAt = validateOptionalDate(getStr(h, "domainExpiresAt").trim(), "도메인 만료일") || null;
  const hasProviderKey = Object.prototype.hasOwnProperty.call(h, "hostingProvider");
  const hostingProvider = getStr(h, "hostingProvider").trim();
  const serverHost = getStr(h, "serverHost").trim();
  const hostingExpiresAt = validateOptionalDate(getStr(h, "hostingExpiresAt").trim(), "호스팅 만료일") || null;
  const hostingAdminUrl = validateOptionalHttpUrl(getStr(h, "hostingAdminUrl").trim(), "호스팅 관리자 주소");
  const hostingAdminId = getStr(h, "hostingAdminId").trim();
  const hostingAdminPassword = getStr(h, "hostingAdminPassword");
  const clearHostingAdminPassword = getBool(h, "clearHostingAdminPassword", false);
  const githubRepoUrl = validateOptionalHttpUrl(getStr(h, "githubRepoUrl").trim(), "GitHub Repository URL");
  const deployProvider = getStr(h, "deployProvider").trim();
  const deployAdminUrl = validateOptionalHttpUrl(getStr(h, "deployAdminUrl").trim(), "배포 관리 URL");
  const serverNotes = getStr(h, "serverNotes").trim();

  if ((clearHostingAdminPassword || hostingAdminPassword.length > 0) && !canManageSecrets) {
    throw new HttpError(403, "호스팅 패스워드를 변경할 권한이 없습니다.", "FORBIDDEN");
  }

  return {
    domainName,
    domainRegistrar,
    domainExpiresAt,
    hasProviderKey,
    hostingProvider,
    serverHost,
    hostingExpiresAt,
    hostingAdminUrl,
    hostingAdminId,
    hostingAdminPassword,
    clearHostingAdminPassword,
    githubRepoUrl,
    deployProvider,
    deployAdminUrl,
    serverNotes
  };
}

function computeHostingSecretFields(existing: HostingInfoRow | null, input: ParsedHostingInput) {
  const finalProvider = input.hasProviderKey ? input.hostingProvider : (existing?.hosting_provider || "");
  let pwCipher = existing?.hosting_admin_pw_ciphertext ?? null;
  let pwIv = existing?.hosting_admin_pw_iv ?? null;
  let pwTag = existing?.hosting_admin_pw_tag ?? null;
  let pwAlg = existing?.hosting_admin_pw_alg ?? null;
  let pwVer = existing?.hosting_admin_pw_key_version ?? null;

  if (input.clearHostingAdminPassword) {
    pwCipher = null;
    pwIv = null;
    pwTag = null;
    pwAlg = null;
    pwVer = null;
  } else if (input.hostingAdminPassword.length > 0) {
    const enc = encryptSecret(input.hostingAdminPassword);
    if (enc) {
      pwCipher = enc.ciphertext;
      pwIv = enc.iv;
      pwTag = enc.tag;
      pwAlg = enc.alg;
      pwVer = enc.keyVersion;
    }
  }

  return { finalProvider, pwCipher, pwIv, pwTag, pwAlg, pwVer };
}

async function upsertHostingInfoFromBody(
  projectId: string,
  body: Record<string, unknown>,
  canManageSecrets: boolean
): Promise<void> {
  const parsed = parseAndAuthorizeHostingInfo(body, canManageSecrets);
  if (!parsed) return;

  const existingRows = await db.sql<HostingInfoRow>`
    SELECT * FROM hosting_info WHERE project_id = ${projectId}::uuid LIMIT 1
  `;
  const existing = existingRows[0] || null;
  const { finalProvider, pwCipher, pwIv, pwTag, pwAlg, pwVer } = computeHostingSecretFields(existing, parsed);

  if (!existing) {
    await db.sql`
      INSERT INTO hosting_info (
        project_id, domain_name, domain_registrar, domain_expires_at,
        hosting_provider, server_host, hosting_expires_at,
        hosting_admin_url, hosting_admin_id,
        hosting_admin_pw_ciphertext, hosting_admin_pw_iv, hosting_admin_pw_tag,
        hosting_admin_pw_alg, hosting_admin_pw_key_version,
        github_repo_url, deploy_provider, deploy_admin_url, server_notes, updated_at
      ) VALUES (
        ${projectId}::uuid, ${parsed.domainName}, ${parsed.domainRegistrar}, ${parsed.domainExpiresAt}::date,
        ${finalProvider}, ${parsed.serverHost}, ${parsed.hostingExpiresAt}::date,
        ${parsed.hostingAdminUrl}, ${parsed.hostingAdminId},
        ${pwCipher}, ${pwIv}, ${pwTag},
        ${pwAlg}, ${pwVer},
        ${parsed.githubRepoUrl}, ${parsed.deployProvider}, ${parsed.deployAdminUrl}, ${parsed.serverNotes}, NOW()
      )
    `;
  } else {
    await db.sql`
      UPDATE hosting_info
      SET
        domain_name = ${parsed.domainName},
        domain_registrar = ${parsed.domainRegistrar},
        domain_expires_at = ${parsed.domainExpiresAt}::date,
        hosting_provider = ${finalProvider},
        server_host = ${parsed.serverHost},
        hosting_expires_at = ${parsed.hostingExpiresAt}::date,
        hosting_admin_url = ${parsed.hostingAdminUrl},
        hosting_admin_id = ${parsed.hostingAdminId},
        hosting_admin_pw_ciphertext = ${pwCipher},
        hosting_admin_pw_iv = ${pwIv},
        hosting_admin_pw_tag = ${pwTag},
        hosting_admin_pw_alg = ${pwAlg},
        hosting_admin_pw_key_version = ${pwVer},
        github_repo_url = ${parsed.githubRepoUrl},
        deploy_provider = ${parsed.deployProvider},
        deploy_admin_url = ${parsed.deployAdminUrl},
        server_notes = ${parsed.serverNotes},
        updated_at = NOW()
      WHERE project_id = ${projectId}::uuid
    `;
  }
}

export async function handleListProjects(req: Request, auth: AuthContext): Promise<Response> {
  const url = new URL(req.url);
  const statusFilter = (url.searchParams.get("status") || "all").trim();
  const assigneeFilter = (url.searchParams.get("assignee") || "all").trim();
  const expiryFilter = (url.searchParams.get("expiry") || "all").trim();
  const dueFilter = (url.searchParams.get("due") || "all").trim();
  const q = (url.searchParams.get("q") || "").trim();
  const showArchived = (url.searchParams.get("archived") || "").toLowerCase() === "true";
  const sort = (url.searchParams.get("sort") || "updated_desc").trim();

  const daysRaw = Number(url.searchParams.get("days") || "30");
  const daysWindow = Number.isInteger(daysRaw) && daysRaw >= 1 && daysRaw <= 365 ? daysRaw : 30;
  const pageRaw = Number(url.searchParams.get("page") || "1");
  let page = Number.isInteger(pageRaw) && pageRaw > 0 ? pageRaw : 1;
  const pageSizeRaw = Number(url.searchParams.get("pageSize") || "25");
  const pageSize = Number.isInteger(pageSizeRaw) && pageSizeRaw >= 5 && pageSizeRaw <= 100 ? pageSizeRaw : 25;

  const [allProjects, allHosting, allUsers, myAccessRows] = await Promise.all([
    db.sql<ProjectRow>`SELECT * FROM projects`,
    db.sql<HostingInfoRow>`SELECT * FROM hosting_info`,
    db.sql<{ id: string; display_name: string }>`SELECT id, display_name FROM users`,
    auth.user.role === "super_admin"
      ? Promise.resolve([] as ProjectAccessRow[])
      : db.sql<ProjectAccessRow>`SELECT * FROM project_access WHERE user_id = ${auth.user.id}::uuid`
  ]);

  const accessSet = new Set(myAccessRows.map((a) => a.project_id));
  const hostingByProject = new Map<string, HostingInfoRow>();
  for (const h of allHosting) hostingByProject.set(h.project_id, h);

  const userNameById = new Map<string, string>();
  for (const u of allUsers) userNameById.set(u.id, u.display_name || "");

  const accessibleAll = allProjects.filter(
    (p) => auth.user.role === "super_admin" || p.assignee_id === auth.user.id || accessSet.has(p.id)
  );
  const accessibleAssigneeIds = new Set<string>();
  for (const p of accessibleAll) {
    if (p.assignee_id) accessibleAssigneeIds.add(p.assignee_id);
  }

  const todayMs = businessTodayMidnightMs();
  const ql = q.toLowerCase();
  const counts: Record<string, number> = {
    all: 0,
    planned: 0,
    in_progress: 0,
    maintenance: 0,
    completed: 0
  };
  const expiryCache = new Map<string, ExpirySummary>();
  const matched: ProjectRow[] = [];

  for (const p of accessibleAll) {
    if (p.is_archived !== showArchived) continue;
    if (!matchesAssigneeFilter(p, assigneeFilter)) continue;

    const hi = hostingByProject.get(p.id) || null;
    const exp = evaluateProjectExpiry(hi, todayMs);

    if (!matchesExpiryFilter(exp, expiryFilter, daysWindow)) continue;
    if (!matchesDueFilter(p, dueFilter, todayMs, daysWindow)) continue;

    // Search ONLY project name, client name, website URL, domain name, assignee name (NEVER credentials/passwords!)
    if (ql) {
      const aName = p.assignee_id ? (userNameById.get(p.assignee_id) || "").toLowerCase() : "";
      const hit =
        (p.name || "").toLowerCase().includes(ql) ||
        (p.client_name || "").toLowerCase().includes(ql) ||
        (p.website_url || "").toLowerCase().includes(ql) ||
        (hi?.domain_name || "").toLowerCase().includes(ql) ||
        aName.includes(ql);
      if (!hit) continue;
    }

    counts.all += 1;
    if (Object.prototype.hasOwnProperty.call(counts, p.status)) counts[p.status] += 1;

    if (statusFilter !== "all" && VALID_STATUSES.has(statusFilter) && p.status !== statusFilter) {
      continue;
    }

    expiryCache.set(p.id, exp);
    matched.push(p);
  }

  if (sort === "name_asc") {
    matched.sort((a, b) => a.name.localeCompare(b.name, "ko", { sensitivity: "base" }));
  } else if (sort === "due_asc") {
    matched.sort((a, b) => (toIsoDateOnly(a.due_date) || "9999-12-31").localeCompare(toIsoDateOnly(b.due_date) || "9999-12-31"));
  } else if (sort === "expiry_asc") {
    matched.sort((a, b) => {
      const ea = expiryCache.get(a.id);
      const eb = expiryCache.get(b.id);
      return (ea?.hasExpiry ? ea.nearestDate : "9999-12-31").localeCompare(
        eb?.hasExpiry ? eb.nearestDate : "9999-12-31"
      );
    });
  } else {
    matched.sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
  }

  const total = matched.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  if (page > totalPages) page = totalPages;

  const pageItems = matched
    .slice((page - 1) * pageSize, page * pageSize)
    .map((p) => toProjectSummaryDto(p, hostingByProject.get(p.id) || null, userNameById, todayMs));

  const assignableUsers = await getScopedFilterUsers(auth.user, accessibleAssigneeIds);

  return jsonResponse(200, {
    items: pageItems,
    total,
    page,
    pageSize,
    totalPages,
    countsByStatus: counts,
    assignableUsers
  });
}

export async function handleCreateProject(req: Request, auth: AuthContext, context: Context): Promise<Response> {
  requireSuperAdmin(auth);
  const body = await readJsonBody(req);

  const name = getStr(body, "name").trim();
  const clientName = getStr(body, "clientName").trim();
  const websiteUrl = validateOptionalHttpUrl(getStr(body, "websiteUrl").trim(), "홈페이지 URL");
  const assigneeId = getStr(body, "assigneeId").trim();
  const status = getStr(body, "status").trim();
  const startDate = validateOptionalDate(getStr(body, "startDate").trim(), "시작일") || null;
  const dueDate = validateOptionalDate(getStr(body, "dueDate").trim(), "완료 예정일") || null;
  const summary = getStr(body, "summary").trim();

  if (!name) throw new HttpError(400, "프로젝트명을 입력해 주세요.", "VALIDATION_ERROR");
  if (!clientName) throw new HttpError(400, "고객사명을 입력해 주세요.", "VALIDATION_ERROR");
  if (!VALID_STATUSES.has(status)) throw new HttpError(400, "올바른 진행 상태를 선택해 주세요.", "VALIDATION_ERROR");

  let validAssigneeId: string | null = null;
  if (assigneeId) {
    if (!isUuid(assigneeId)) throw new HttpError(400, "유효하지 않은 담당자입니다.", "VALIDATION_ERROR");
    const uRows = await db.sql<{ id: string }>`SELECT id FROM users WHERE id = ${assigneeId}::uuid LIMIT 1`;
    if (uRows.length === 0) throw new HttpError(400, "유효하지 않은 담당자입니다.", "VALIDATION_ERROR");
    validAssigneeId = assigneeId;
  }

  const inserted = await db.sql<ProjectRow>`
    INSERT INTO projects (name, client_name, website_url, assignee_id, status, start_date, due_date, summary, created_by)
    VALUES (
      ${name}, ${clientName}, ${websiteUrl}, ${validAssigneeId}::uuid, ${status},
      ${startDate}::date, ${dueDate}::date, ${summary}, ${auth.user.id}::uuid
    )
    RETURNING *
  `;
  const proj = inserted[0];

  if (validAssigneeId) {
    await ensureProjectAccess(proj.id, validAssigneeId, true, false, auth.user.id);
  }

  await upsertHostingInfoFromBody(proj.id, body, true);
  await addAudit({
    actorId: auth.user.id,
    action: "project.create",
    targetType: "project",
    targetId: proj.id,
    projectId: proj.id,
    summary: `${proj.name} 프로젝트 등록`,
    ip: getClientIp(req, context)
  });

  const [hiRows, userRows] = await Promise.all([
    db.sql<HostingInfoRow>`SELECT * FROM hosting_info WHERE project_id = ${proj.id}::uuid LIMIT 1`,
    db.sql<{ id: string; display_name: string }>`SELECT id, display_name FROM users`
  ]);
  const userNameById = new Map(userRows.map((u) => [u.id, u.display_name || ""]));

  return jsonResponse(201, {
    project: toProjectSummaryDto(proj, hiRows[0] || null, userNameById, businessTodayMidnightMs())
  });
}

export async function handleGetProject(auth: AuthContext, projectId: string): Promise<Response> {
  if (!isUuid(projectId)) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  if (!(await canAccessProject(auth.user, proj))) {
    throw new HttpError(403, "이 프로젝트에 대한 접근 권한이 없습니다.", "FORBIDDEN");
  }

  const [canEdit, canViewCreds, hiRows, credRows, commentRows, attRows, userRows, assignableUsers] =
    await Promise.all([
      canEditProject(auth.user, proj),
      canViewCredentials(auth.user, proj),
      db.sql<HostingInfoRow>`SELECT * FROM hosting_info WHERE project_id = ${proj.id}::uuid LIMIT 1`,
      db.sql<CredentialRow>`SELECT * FROM credentials WHERE project_id = ${proj.id}::uuid ORDER BY created_at ASC`,
      db.sql<CommentRow>`SELECT * FROM comments WHERE project_id = ${proj.id}::uuid ORDER BY created_at DESC`,
      db.sql<AttachmentRow>`SELECT * FROM attachments WHERE project_id = ${proj.id}::uuid AND is_deleted = FALSE ORDER BY created_at DESC`,
      db.sql<{ id: string; display_name: string; role: string }>`SELECT id, display_name, role FROM users`,
      getAssignableUsers()
    ]);

  const userMap = new Map(userRows.map((u) => [u.id, u]));
  const userNameById = new Map(userRows.map((u) => [u.id, u.display_name || ""]));

  const attDtos = attRows.map((a) => ({
    id: a.id,
    projectId: a.project_id,
    commentId: a.comment_id,
    uploaderId: a.uploader_id,
    uploaderName: userNameById.get(a.uploader_id) || "",
    originalFilename: a.original_filename,
    mimeType: a.mime_type,
    sizeBytes: Number(a.size_bytes),
    downloadUrl: `/api/attachments/${a.id}/download`,
    createdAt: toIsoTimestamp(a.created_at)
  }));

  const isSuperAdmin = auth.user.role === "super_admin";
  const commentDtos = commentRows.map((c) => {
    const author = userMap.get(c.author_id);
    return {
      id: c.id,
      projectId: c.project_id,
      authorId: c.author_id,
      authorName: author?.display_name || "알 수 없음",
      authorRole: author?.role || "manager",
      body: c.is_deleted ? "" : c.body,
      isEdited: c.is_edited,
      editedAt: toIsoTimestamp(c.edited_at),
      isDeleted: c.is_deleted,
      deletedAt: toIsoTimestamp(c.deleted_at),
      canEdit: !c.is_deleted && canEdit && c.author_id === auth.user.id,
      canDelete: !c.is_deleted && (isSuperAdmin || (canEdit && c.author_id === auth.user.id)),
      canRestore: c.is_deleted && (isSuperAdmin || (canEdit && c.author_id === auth.user.id)),
      attachments: attDtos.filter((a) => a.commentId === c.id),
      createdAt: toIsoTimestamp(c.created_at)
    };
  });

  const hi = hiRows[0] || null;
  const todayMs = businessTodayMidnightMs();
  const summaryDto = toProjectSummaryDto(proj, hi, userNameById, todayMs);

  const resp: Record<string, unknown> = {
    project: {
      ...summaryDto,
      summary: proj.summary || "",
      archivedAt: toIsoTimestamp(proj.archived_at)
    },
    hostingInfo: toHostingDto(hi, proj.website_url, todayMs),
    credentials: credRows.map(toSafeCredentialDto),
    comments: commentDtos,
    attachments: attDtos,
    assignableUsers,
    permissions: {
      canEdit,
      canArchive: isSuperAdmin,
      canManageAccess: isSuperAdmin,
      canViewCredentials: canViewCreds,
      canManageCredentials: isSuperAdmin || (canEdit && canViewCreds)
    }
  };

  if (isSuperAdmin) {
    const accRows = await db.sql<ProjectAccessRow>`
      SELECT * FROM project_access WHERE project_id = ${proj.id}::uuid
    `;
    resp.accessList = accRows.map((a) => ({
      userId: a.user_id,
      displayName: userNameById.get(a.user_id) || "",
      canEdit: a.can_edit,
      canViewCredentials: a.can_view_credentials
    }));
  }

  return jsonResponse(200, resp);
}

export async function handleUpdateProject(
  req: Request,
  auth: AuthContext,
  context: Context,
  projectId: string
): Promise<Response> {
  if (!isUuid(projectId)) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  const body = await readJsonBody(req);

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  const canEdit = await canEditProject(auth.user, proj);
  if (!canEdit) throw new HttpError(403, "이 프로젝트를 수정할 권한이 없습니다.", "FORBIDDEN");

  const name = getStr(body, "name").trim();
  const clientName = getStr(body, "clientName").trim();
  const websiteUrl = validateOptionalHttpUrl(getStr(body, "websiteUrl").trim(), "홈페이지 URL");
  const status = getStr(body, "status").trim();
  const startDate = validateOptionalDate(getStr(body, "startDate").trim(), "시작일") || null;
  const dueDate = validateOptionalDate(getStr(body, "dueDate").trim(), "완료 예정일") || null;
  const summary = getStr(body, "summary").trim();

  if (!name) throw new HttpError(400, "프로젝트명을 입력해 주세요.", "VALIDATION_ERROR");
  if (!clientName) throw new HttpError(400, "고객사명을 입력해 주세요.", "VALIDATION_ERROR");
  if (!VALID_STATUSES.has(status)) throw new HttpError(400, "올바른 진행 상태를 선택해 주세요.", "VALIDATION_ERROR");

  let nextAssigneeId = proj.assignee_id;
  let assigneeToEnsureAccess: string | null = null;
  if (auth.user.role === "super_admin" && Object.prototype.hasOwnProperty.call(body, "assigneeId")) {
    const rawAid = getStr(body, "assigneeId").trim();
    if (!rawAid) {
      nextAssigneeId = null;
    } else {
      if (!isUuid(rawAid)) throw new HttpError(400, "유효하지 않은 담당자입니다.", "VALIDATION_ERROR");
      const uRows = await db.sql<{ id: string }>`SELECT id FROM users WHERE id = ${rawAid}::uuid LIMIT 1`;
      if (uRows.length === 0) throw new HttpError(400, "유효하지 않은 담당자입니다.", "VALIDATION_ERROR");
      nextAssigneeId = rawAid;
      assigneeToEnsureAccess = rawAid;
    }
  }

  // Pre-validate & authorize hostingInfo BEFORE any DB write so rejected requests never leave partial changes
  let parsedHosting: ParsedHostingInput | null = null;
  if (Object.prototype.hasOwnProperty.call(body, "hostingInfo")) {
    const canManageSecrets =
      auth.user.role === "super_admin" || (canEdit && (await canViewCredentials(auth.user, proj)));
    parsedHosting = parseAndAuthorizeHostingInfo(body, canManageSecrets);
  }

  const updated = await withTransaction<ProjectRow>(async (client) => {
    const updatedRes = await client.query(
      `UPDATE projects
       SET
         name = $1,
         client_name = $2,
         website_url = $3,
         assignee_id = $4::uuid,
         status = $5,
         start_date = $6::date,
         due_date = $7::date,
         summary = $8,
         updated_at = NOW()
       WHERE id = $9::uuid
       RETURNING *`,
      [name, clientName, websiteUrl, nextAssigneeId, status, startDate, dueDate, summary, proj.id]
    );
    const nextProject = updatedRes.rows[0] as unknown as ProjectRow;

    if (assigneeToEnsureAccess) {
      await client.query(
        `INSERT INTO project_access (project_id, user_id, can_edit, can_view_credentials, granted_by)
         VALUES ($1::uuid, $2::uuid, TRUE, FALSE, $3::uuid)
         ON CONFLICT (project_id, user_id) DO NOTHING`,
        [proj.id, assigneeToEnsureAccess, auth.user.id]
      );
    }

    if (parsedHosting) {
      const existingRes = await client.query(
        "SELECT * FROM hosting_info WHERE project_id = $1::uuid LIMIT 1",
        [proj.id]
      );
      const existing = (existingRes.rows[0] as unknown as HostingInfoRow | undefined) || null;
      const { finalProvider, pwCipher, pwIv, pwTag, pwAlg, pwVer } = computeHostingSecretFields(
        existing,
        parsedHosting
      );

      if (!existing) {
        await client.query(
          `INSERT INTO hosting_info (
             project_id, domain_name, domain_registrar, domain_expires_at,
             hosting_provider, server_host, hosting_expires_at,
             hosting_admin_url, hosting_admin_id,
             hosting_admin_pw_ciphertext, hosting_admin_pw_iv, hosting_admin_pw_tag,
             hosting_admin_pw_alg, hosting_admin_pw_key_version,
             github_repo_url, deploy_provider, deploy_admin_url, server_notes, updated_at
           ) VALUES (
             $1::uuid, $2, $3, $4::date,
             $5, $6, $7::date,
             $8, $9,
             $10, $11, $12,
             $13, $14,
             $15, $16, $17, $18, NOW()
           )`,
          [
            proj.id,
            parsedHosting.domainName,
            parsedHosting.domainRegistrar,
            parsedHosting.domainExpiresAt,
            finalProvider,
            parsedHosting.serverHost,
            parsedHosting.hostingExpiresAt,
            parsedHosting.hostingAdminUrl,
            parsedHosting.hostingAdminId,
            pwCipher,
            pwIv,
            pwTag,
            pwAlg,
            pwVer,
            parsedHosting.githubRepoUrl,
            parsedHosting.deployProvider,
            parsedHosting.deployAdminUrl,
            parsedHosting.serverNotes
          ]
        );
      } else {
        await client.query(
          `UPDATE hosting_info
           SET
             domain_name = $1,
             domain_registrar = $2,
             domain_expires_at = $3::date,
             hosting_provider = $4,
             server_host = $5,
             hosting_expires_at = $6::date,
             hosting_admin_url = $7,
             hosting_admin_id = $8,
             hosting_admin_pw_ciphertext = $9,
             hosting_admin_pw_iv = $10,
             hosting_admin_pw_tag = $11,
             hosting_admin_pw_alg = $12,
             hosting_admin_pw_key_version = $13,
             github_repo_url = $14,
             deploy_provider = $15,
             deploy_admin_url = $16,
             server_notes = $17,
             updated_at = NOW()
           WHERE project_id = $18::uuid`,
          [
            parsedHosting.domainName,
            parsedHosting.domainRegistrar,
            parsedHosting.domainExpiresAt,
            finalProvider,
            parsedHosting.serverHost,
            parsedHosting.hostingExpiresAt,
            parsedHosting.hostingAdminUrl,
            parsedHosting.hostingAdminId,
            pwCipher,
            pwIv,
            pwTag,
            pwAlg,
            pwVer,
            parsedHosting.githubRepoUrl,
            parsedHosting.deployProvider,
            parsedHosting.deployAdminUrl,
            parsedHosting.serverNotes,
            proj.id
          ]
        );
      }
    }

    return nextProject;
  });

  await addAudit({
    actorId: auth.user.id,
    action: "project.update",
    targetType: "project",
    targetId: proj.id,
    projectId: proj.id,
    summary: `${updated.name} 프로젝트 정보 수정`,
    ip: getClientIp(req, context)
  });

  const [hiRows, userRows] = await Promise.all([
    db.sql<HostingInfoRow>`SELECT * FROM hosting_info WHERE project_id = ${proj.id}::uuid LIMIT 1`,
    db.sql<{ id: string; display_name: string }>`SELECT id, display_name FROM users`
  ]);
  const userNameById = new Map(userRows.map((u) => [u.id, u.display_name || ""]));

  return jsonResponse(200, {
    project: {
      ...toProjectSummaryDto(updated, hiRows[0] || null, userNameById, businessTodayMidnightMs()),
      summary: updated.summary || "",
      archivedAt: toIsoTimestamp(updated.archived_at)
    }
  });
}

export async function handleArchiveProject(
  req: Request,
  auth: AuthContext,
  context: Context,
  projectId: string
): Promise<Response> {
  requireSuperAdmin(auth);
  if (!isUuid(projectId)) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  const body = await readJsonBody(req);
  const archived = getBool(body, "archived", true);

  const rows = await db.sql<ProjectRow>`
    UPDATE projects
    SET is_archived = ${archived}, archived_at = ${archived ? new Date().toISOString() : null}::timestamptz, updated_at = NOW()
    WHERE id = ${projectId}::uuid
    RETURNING *
  `;
  const proj = rows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");

  await addAudit({
    actorId: auth.user.id,
    action: archived ? "project.archive" : "project.restore",
    targetType: "project",
    targetId: proj.id,
    projectId: proj.id,
    summary: `${proj.name}${archived ? " 프로젝트 보관 처리" : " 프로젝트 보관 해제"}`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(200, { ok: true, isArchived: proj.is_archived });
}

export async function handleUpdateProjectAccess(
  req: Request,
  auth: AuthContext,
  context: Context,
  projectId: string
): Promise<Response> {
  requireSuperAdmin(auth);
  if (!isUuid(projectId)) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  const body = await readJsonBody(req);

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");

  const entries = Array.isArray(body.entries) ? body.entries : [];
  await withTransaction(async (client) => {
    await client.query("DELETE FROM project_access WHERE project_id = $1::uuid", [proj.id]);

    const seen = new Set<string>();
    for (const rawItem of entries) {
      if (!rawItem || typeof rawItem !== "object") continue;
      const item = rawItem as Record<string, unknown>;
      const uid = getStr(item, "userId").trim();
      if (!uid || !isUuid(uid) || seen.has(uid)) continue;

      const uCheck = await client.query("SELECT id FROM users WHERE id = $1::uuid LIMIT 1", [uid]);
      if (uCheck.rows.length === 0) continue;

      seen.add(uid);
      const canEdit = getBool(item, "canEdit", true);
      const canViewCreds = getBool(item, "canViewCredentials", false);
      await client.query(
        `INSERT INTO project_access (project_id, user_id, can_edit, can_view_credentials, granted_by)
         VALUES ($1::uuid, $2::uuid, $3, $4, $5::uuid)`,
        [proj.id, uid, canEdit, canViewCreds, auth.user.id]
      );
    }
  });

  await addAudit({
    actorId: auth.user.id,
    action: "project.access_update",
    targetType: "project",
    targetId: proj.id,
    projectId: proj.id,
    summary: `${proj.name} 접근 및 접속정보 열람 권한 변경`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(200, { ok: true });
}

export async function handleRevealHostingPassword(auth: AuthContext, projectId: string): Promise<Response> {
  if (!isUuid(projectId)) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");

  if (!(await canViewCredentials(auth.user, proj))) {
    throw new HttpError(
      403,
      "호스팅 패스워드 열람 권한이 없습니다. 최고 관리자에게 권한 승인을 요청해 주세요.",
      "CREDENTIAL_FORBIDDEN"
    );
  }

  const hiRows = await db.sql<HostingInfoRow>`
    SELECT * FROM hosting_info WHERE project_id = ${proj.id}::uuid LIMIT 1
  `;
  const hi = hiRows[0];
  if (!hi || !hi.hosting_admin_pw_ciphertext) {
    throw new HttpError(404, "저장된 호스팅 패스워드가 없습니다.", "NO_SECRET");
  }

  // NEVER write hosting password plaintext or secret details into any log!
  const plaintext = decryptCipherParts(
    hi.hosting_admin_pw_ciphertext,
    hi.hosting_admin_pw_iv,
    hi.hosting_admin_pw_tag,
    hi.hosting_admin_pw_alg,
    hi.hosting_admin_pw_key_version
  );

  return jsonResponse(200, { secret: plaintext, revealSeconds: 15 });
}
