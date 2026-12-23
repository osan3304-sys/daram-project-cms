import type { Context } from "@netlify/functions";
import { addAudit, canEditProject, canViewCredentials, requireSuperAdmin } from "../auth.js";
import { decryptCipherParts, encryptSecret } from "../crypto.js";
import { db } from "../db.js";
import {
  getBool,
  getClientIp,
  getStr,
  isUuid,
  jsonResponse,
  readJsonBody,
  toIsoTimestamp,
  VALID_CRED_TYPES,
  validateOptionalHttpUrl,
  validateOptionalPort
} from "../http.js";
import { AuthContext, CredentialRow, HttpError, ProjectRow } from "../types.js";

export function toSafeCredentialDto(c: CredentialRow): Record<string, unknown> {
  // NEVER include secret_ciphertext or plaintext secret!
  return {
    id: c.id,
    credType: c.cred_type,
    label: c.label,
    protocol: c.protocol || "",
    hostOrUrl: c.host_or_url || "",
    port: c.port,
    dbType: c.db_type || "",
    dbName: c.db_name || "",
    username: c.username || "",
    hasSecret: Boolean(c.secret_ciphertext),
    secretRef: c.secret_ref || "",
    notes: c.notes || "",
    updatedAt: toIsoTimestamp(c.updated_at)
  };
}

export async function handleCreateCredential(
  req: Request,
  auth: AuthContext,
  context: Context,
  projectId: string
): Promise<Response> {
  if (!isUuid(projectId)) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  const body = await readJsonBody(req);

  const credType = getStr(body, "credType").trim();
  const label = getStr(body, "label").trim();
  const protocol = getStr(body, "protocol").trim();
  let hostOrUrl = getStr(body, "hostOrUrl").trim();
  const port = validateOptionalPort(body.port);
  const dbType = getStr(body, "dbType").trim();
  const dbName = getStr(body, "dbName").trim();
  const username = getStr(body, "username").trim();
  const secret = getStr(body, "secret");
  const secretRef = getStr(body, "secretRef").trim();
  const notes = getStr(body, "notes").trim();

  if (!VALID_CRED_TYPES.has(credType)) {
    throw new HttpError(400, "올바른 접속 유형을 선택해 주세요.", "VALIDATION_ERROR");
  }
  if (!label) throw new HttpError(400, "항목 이름을 입력해 주세요.", "VALIDATION_ERROR");
  if (credType === "web_admin" && hostOrUrl) {
    hostOrUrl = validateOptionalHttpUrl(hostOrUrl, "관리자 URL");
  }

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");

  const allowed =
    auth.user.role === "super_admin" ||
    ((await canEditProject(auth.user, proj)) && (await canViewCredentials(auth.user, proj)));
  if (!allowed) throw new HttpError(403, "접속 정보를 등록할 권한이 없습니다.", "FORBIDDEN");

  const enc = secret ? encryptSecret(secret) : null;
  const rows = await db.sql<CredentialRow>`
    INSERT INTO credentials (
      project_id, cred_type, label, protocol, host_or_url, port,
      db_type, db_name, username,
      secret_ciphertext, secret_iv, secret_tag, secret_alg, secret_key_version,
      secret_ref, notes, created_by
    ) VALUES (
      ${proj.id}::uuid, ${credType}, ${label}, ${protocol}, ${hostOrUrl}, ${port},
      ${dbType}, ${dbName}, ${username},
      ${enc?.ciphertext ?? null}, ${enc?.iv ?? null}, ${enc?.tag ?? null},
      ${enc?.alg ?? null}, ${enc?.keyVersion ?? null},
      ${secretRef}, ${notes}, ${auth.user.id}::uuid
    )
    RETURNING *
  `;
  const cred = rows[0];

  await db.sql`UPDATE projects SET updated_at = NOW() WHERE id = ${proj.id}::uuid`;
  await addAudit({
    actorId: auth.user.id,
    action: "credential.create",
    targetType: "credential",
    targetId: cred.id,
    projectId: proj.id,
    summary: `${proj.name} 접속 정보 추가 (${cred.label})`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(201, { credential: toSafeCredentialDto(cred) });
}

export async function handleUpdateCredential(
  req: Request,
  auth: AuthContext,
  context: Context,
  projectId: string,
  credId: string
): Promise<Response> {
  if (!isUuid(projectId) || !isUuid(credId)) {
    throw new HttpError(404, "접속 정보를 찾을 수 없습니다.", "NOT_FOUND");
  }
  const body = await readJsonBody(req);

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");

  const allowed =
    auth.user.role === "super_admin" ||
    ((await canEditProject(auth.user, proj)) && (await canViewCredentials(auth.user, proj)));
  if (!allowed) throw new HttpError(403, "접속 정보를 수정할 권한이 없습니다.", "FORBIDDEN");

  const credRows = await db.sql<CredentialRow>`
    SELECT * FROM credentials WHERE id = ${credId}::uuid AND project_id = ${proj.id}::uuid LIMIT 1
  `;
  const cred = credRows[0];
  if (!cred) throw new HttpError(404, "접속 정보를 찾을 수 없습니다.", "NOT_FOUND");

  const label = getStr(body, "label").trim();
  if (!label) throw new HttpError(400, "항목 이름을 입력해 주세요.", "VALIDATION_ERROR");

  let hostOrUrl = getStr(body, "hostOrUrl").trim();
  if (cred.cred_type === "web_admin" && hostOrUrl) {
    hostOrUrl = validateOptionalHttpUrl(hostOrUrl, "관리자 URL");
  }

  const protocol = getStr(body, "protocol").trim();
  const port = validateOptionalPort(body.port);
  const dbType = getStr(body, "dbType").trim();
  const dbName = getStr(body, "dbName").trim();
  const username = getStr(body, "username").trim();
  const secretRef = getStr(body, "secretRef").trim();
  const notes = getStr(body, "notes").trim();
  const clearSecret = getBool(body, "clearSecret", false);
  const newSecret = getStr(body, "secret");

  let sCipher = cred.secret_ciphertext;
  let sIv = cred.secret_iv;
  let sTag = cred.secret_tag;
  let sAlg = cred.secret_alg;
  let sVer = cred.secret_key_version;

  if (clearSecret) {
    sCipher = null;
    sIv = null;
    sTag = null;
    sAlg = null;
    sVer = null;
  } else if (newSecret) {
    const enc = encryptSecret(newSecret);
    if (enc) {
      sCipher = enc.ciphertext;
      sIv = enc.iv;
      sTag = enc.tag;
      sAlg = enc.alg;
      sVer = enc.keyVersion;
    }
  }

  const updatedRows = await db.sql<CredentialRow>`
    UPDATE credentials
    SET
      label = ${label},
      protocol = ${protocol},
      host_or_url = ${hostOrUrl},
      port = ${port},
      db_type = ${dbType},
      db_name = ${dbName},
      username = ${username},
      secret_ciphertext = ${sCipher},
      secret_iv = ${sIv},
      secret_tag = ${sTag},
      secret_alg = ${sAlg},
      secret_key_version = ${sVer},
      secret_ref = ${secretRef},
      notes = ${notes},
      updated_at = NOW()
    WHERE id = ${cred.id}::uuid
    RETURNING *
  `;

  await db.sql`UPDATE projects SET updated_at = NOW() WHERE id = ${proj.id}::uuid`;
  await addAudit({
    actorId: auth.user.id,
    action: "credential.update",
    targetType: "credential",
    targetId: cred.id,
    projectId: proj.id,
    summary: `${proj.name} 접속 정보 수정 (${label})`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(200, { credential: toSafeCredentialDto(updatedRows[0]) });
}

export async function handleDeleteCredential(
  req: Request,
  auth: AuthContext,
  context: Context,
  projectId: string,
  credId: string
): Promise<Response> {
  requireSuperAdmin(auth);
  if (!isUuid(projectId) || !isUuid(credId)) {
    throw new HttpError(404, "접속 정보를 찾을 수 없습니다.", "NOT_FOUND");
  }

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");

  const deleted = await db.sql<CredentialRow>`
    DELETE FROM credentials
    WHERE id = ${credId}::uuid AND project_id = ${proj.id}::uuid
    RETURNING *
  `;
  const cred = deleted[0];
  if (!cred) throw new HttpError(404, "접속 정보를 찾을 수 없습니다.", "NOT_FOUND");

  await db.sql`UPDATE projects SET updated_at = NOW() WHERE id = ${proj.id}::uuid`;
  await addAudit({
    actorId: auth.user.id,
    action: "credential.delete",
    targetType: "credential",
    targetId: cred.id,
    projectId: proj.id,
    summary: `${proj.name} 접속 정보 삭제 (${cred.label})`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(200, { ok: true });
}

export async function handleRevealCredential(
  req: Request,
  auth: AuthContext,
  context: Context,
  projectId: string,
  credId: string
): Promise<Response> {
  if (!isUuid(projectId) || !isUuid(credId)) {
    throw new HttpError(404, "접속 정보를 찾을 수 없습니다.", "NOT_FOUND");
  }

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");

  if (!(await canViewCredentials(auth.user, proj))) {
    await addAudit({
      actorId: auth.user.id,
      action: "credential.reveal_denied",
      targetType: "credential",
      targetId: credId,
      projectId: proj.id,
      summary: `${proj.name} 접속 암호 열람 거부 (권한 없음)`,
      ip: getClientIp(req, context)
    });
    throw new HttpError(
      403,
      "접속 비밀번호 열람 권한이 없습니다. 최고 관리자에게 권한 승인을 요청해 주세요.",
      "CREDENTIAL_FORBIDDEN"
    );
  }

  const credRows = await db.sql<CredentialRow>`
    SELECT * FROM credentials WHERE id = ${credId}::uuid AND project_id = ${proj.id}::uuid LIMIT 1
  `;
  const cred = credRows[0];
  if (!cred) throw new HttpError(404, "접속 정보를 찾을 수 없습니다.", "NOT_FOUND");
  if (!cred.secret_ciphertext) {
    throw new HttpError(404, "저장된 비밀번호가 없습니다.", "NO_SECRET");
  }

  const plaintext = decryptCipherParts(
    cred.secret_ciphertext,
    cred.secret_iv,
    cred.secret_tag,
    cred.secret_alg,
    cred.secret_key_version
  );

  // NEVER write plaintext into audit_log!
  await addAudit({
    actorId: auth.user.id,
    action: "credential.reveal",
    targetType: "credential",
    targetId: cred.id,
    projectId: proj.id,
    summary: `${proj.name} 접속 암호 일시 열람 (${cred.label})`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(200, { secret: plaintext, revealSeconds: 15 });
}
