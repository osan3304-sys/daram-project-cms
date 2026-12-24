import { getScopedFilterUsers } from "../auth.js";
import { db } from "../db.js";
import { businessTodayMidnightMs, daysBetweenIsoAndToday, extractDomainFromUrl, jsonResponse, toIsoDateOnly, toIsoTimestamp } from "../http.js";
import { AuditLogRow, AuthContext, HostingInfoRow, ProjectAccessRow, ProjectRow } from "../types.js";
import { matchesAssigneeFilter, toProjectSummaryDto } from "./projects.js";

export async function handleDashboard(req: Request, auth: AuthContext): Promise<Response> {
  const url = new URL(req.url);
  const assigneeFilter = (url.searchParams.get("assignee") || "all").trim();
  const parsedDays = Number(url.searchParams.get("days") || "30");
  const periodDays = Number.isInteger(parsedDays) && parsedDays >= 1 && parsedDays <= 365 ? parsedDays : 30;

  const [allProjects, allHosting, allUsers, myAccessRows] = await Promise.all([
    db.sql<ProjectRow>`SELECT * FROM projects ORDER BY updated_at DESC`,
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

  const active: ProjectRow[] = [];
  const scopedIds = new Set<string>();
  let planned = 0;
  let inProgress = 0;
  let maintenance = 0;
  let completed = 0;
  let archived = 0;
  let unassignedCount = 0;

  for (const p of accessibleAll) {
    if (!matchesAssigneeFilter(p, assigneeFilter)) continue;
    scopedIds.add(p.id);
    if (p.is_archived) {
      archived += 1;
      continue;
    }
    active.push(p);
    if (p.status === "planned") planned += 1;
    else if (p.status === "in_progress") inProgress += 1;
    else if (p.status === "maintenance") maintenance += 1;
    else if (p.status === "completed") completed += 1;
    if (!p.assignee_id) unassignedCount += 1;
  }

  const todayMs = businessTodayMidnightMs();
  const recentProjects = active
    .slice(0, 6)
    .map((p) => toProjectSummaryDto(p, hostingByProject.get(p.id) || null, userNameById, todayMs));

  const expiring: Array<Record<string, unknown>> = [];
  const dueAttention: Array<Record<string, unknown>> = [];
  let overdueExpiryCount = 0;
  let soonExpiryCount = 0;
  let overdueDueCount = 0;
  let soonDueCount = 0;

  for (const proj of active) {
    const assigneeName = proj.assignee_id ? userNameById.get(proj.assignee_id) || "" : "";
    const dueStr = toIsoDateOnly(proj.due_date);

    if (proj.status !== "completed" && dueStr) {
      const dueDays = daysBetweenIsoAndToday(dueStr, todayMs);
      if (dueDays !== null) {
        if (dueDays < 0) {
          overdueDueCount += 1;
          dueAttention.push({
            projectId: proj.id,
            projectName: proj.name,
            clientName: proj.client_name,
            assigneeName,
            status: proj.status,
            dueDate: dueStr,
            daysLeft: dueDays,
            isOverdue: true
          });
        } else if (dueDays <= periodDays) {
          soonDueCount += 1;
          dueAttention.push({
            projectId: proj.id,
            projectName: proj.name,
            clientName: proj.client_name,
            assigneeName,
            status: proj.status,
            dueDate: dueStr,
            daysLeft: dueDays,
            isOverdue: false
          });
        }
      }
    }

    const hi = hostingByProject.get(proj.id);
    if (!hi) continue;

    const dExp = toIsoDateOnly(hi.domain_expires_at);
    if (dExp) {
      const dDays = daysBetweenIsoAndToday(dExp, todayMs);
      if (dDays !== null && dDays <= periodDays) {
        const isOver = dDays < 0;
        if (isOver) overdueExpiryCount += 1;
        else soonExpiryCount += 1;
        expiring.push({
          projectId: proj.id,
          projectName: proj.name,
          clientName: proj.client_name,
          assigneeName,
          kind: "domain",
          kindLabel: "도메인",
          provider: hi.domain_registrar || "",
          target: hi.domain_name || extractDomainFromUrl(proj.website_url),
          expiresAt: dExp,
          daysLeft: dDays,
          isOverdue: isOver
        });
      }
    }

    const hExp = toIsoDateOnly(hi.hosting_expires_at);
    if (hExp) {
      const hDays = daysBetweenIsoAndToday(hExp, todayMs);
      if (hDays !== null && hDays <= periodDays) {
        const isOver = hDays < 0;
        if (isOver) overdueExpiryCount += 1;
        else soonExpiryCount += 1;
        expiring.push({
          projectId: proj.id,
          projectName: proj.name,
          clientName: proj.client_name,
          assigneeName,
          kind: "hosting",
          kindLabel: "호스팅",
          provider: hi.hosting_provider || "",
          target: hi.server_host || "",
          expiresAt: hExp,
          daysLeft: hDays,
          isOverdue: isOver
        });
      }
    }
  }

  expiring.sort((a, b) => Number(a.daysLeft) - Number(b.daysLeft));
  dueAttention.sort((a, b) => Number(a.daysLeft) - Number(b.daysLeft));

  const auditRows = await db.sql<AuditLogRow>`
    SELECT * FROM audit_log
    WHERE created_at >= NOW() - (${periodDays} * INTERVAL '1 day')
    ORDER BY created_at DESC
    LIMIT 200
  `;

  const includeGlobalAudit =
    auth.user.role === "super_admin" && (!assigneeFilter || assigneeFilter === "all");

  const recentActivity = auditRows
    .filter((a) => includeGlobalAudit || (a.project_id && scopedIds.has(a.project_id)))
    .slice(0, 10)
    .map((a) => ({
      id: a.id,
      action: a.action,
      actorName: a.actor_id ? userNameById.get(a.actor_id) || "" : "",
      projectId: a.project_id,
      summary: a.summary,
      createdAt: toIsoTimestamp(a.created_at)
    }));

  const assignableUsers = await getScopedFilterUsers(auth.user, accessibleAssigneeIds);

  return jsonResponse(200, {
    metrics: {
      total: active.length,
      planned,
      inProgress,
      maintenance,
      completed,
      archived
    },
    priority: {
      overdueExpiryCount,
      soonExpiryCount,
      overdueDueCount,
      soonDueCount,
      unassignedCount
    },
    recentProjects,
    expiringSoon: expiring.slice(0, 20),
    dueAttention: dueAttention.slice(0, 10),
    recentActivity,
    assignableUsers,
    appliedFilters: {
      assignee: assigneeFilter,
      days: periodDays
    }
  });
}
