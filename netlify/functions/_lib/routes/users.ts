import type { Context } from "@netlify/functions";
import { addAudit, requireSuperAdmin, revokeUserSessions, toSafeUserDto } from "../auth.js";
import { hashPassword } from "../crypto.js";
import { db } from "../db.js";
import { getBool, getClientIp, getStr, isUuid, jsonResponse, readJsonBody } from "../http.js";
import { AuthContext, HttpError, UserRow } from "../types.js";

export async function handleListUsers(auth: AuthContext): Promise<Response> {
  requireSuperAdmin(auth);
  const rows = await db.sql<UserRow>`
    SELECT * FROM users
    ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END, display_name ASC
  `;
  return jsonResponse(200, { users: rows.map(toSafeUserDto) });
}

export async function handleCreateUser(req: Request, auth: AuthContext, context: Context): Promise<Response> {
  requireSuperAdmin(auth);
  const body = await readJsonBody(req);

  const username = getStr(body, "username").trim();
  const displayName = getStr(body, "displayName").trim();
  const role = getStr(body, "role").trim();
  const tempPassword = getStr(body, "temporaryPassword");
  const isActive = getBool(body, "isActive", true);

  if (!/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
    throw new HttpError(400, "아이디는 3~32자의 영문, 숫자, ., _, -만 사용할 수 있습니다.", "VALIDATION_ERROR");
  }
  if (!displayName) throw new HttpError(400, "표시 이름을 입력해 주세요.", "VALIDATION_ERROR");
  if (role !== "super_admin" && role !== "manager") {
    throw new HttpError(400, "올바른 역할을 선택해 주세요.", "VALIDATION_ERROR");
  }
  if (!tempPassword || tempPassword.length < 8) {
    throw new HttpError(400, "초기 임시 비밀번호는 8자 이상이어야 합니다.", "VALIDATION_ERROR");
  }

  const dupRows = await db.sql<{ id: string }>`
    SELECT id FROM users WHERE LOWER(username) = LOWER(${username}) LIMIT 1
  `;
  if (dupRows.length > 0) {
    throw new HttpError(409, "이미 사용 중인 아이디입니다.", "DUPLICATE_USERNAME");
  }

  const pwHash = hashPassword(tempPassword);
  const inserted = await db.sql<UserRow>`
    INSERT INTO users (username, display_name, role, password_hash, is_active, must_change_password, created_by)
    VALUES (${username}, ${displayName}, ${role}, ${pwHash}, ${isActive}, TRUE, ${auth.user.id}::uuid)
    RETURNING *
  `;
  const user = inserted[0];

  await addAudit({
    actorId: auth.user.id,
    action: "user.create",
    targetType: "user",
    targetId: user.id,
    projectId: null,
    summary: `${user.display_name} (${user.username}) 계정 생성`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(201, { user: toSafeUserDto(user) });
}

export async function handleUpdateUser(
  req: Request,
  auth: AuthContext,
  context: Context,
  userId: string
): Promise<Response> {
  requireSuperAdmin(auth);
  if (!isUuid(userId)) throw new HttpError(404, "계정을 찾을 수 없습니다.", "NOT_FOUND");
  const body = await readJsonBody(req);

  const rows = await db.sql<UserRow>`SELECT * FROM users WHERE id = ${userId}::uuid LIMIT 1`;
  const target = rows[0];
  if (!target) throw new HttpError(404, "계정을 찾을 수 없습니다.", "NOT_FOUND");

  const displayName = getStr(body, "displayName").trim();
  const role = getStr(body, "role").trim();
  const isActive = getBool(body, "isActive", target.is_active);

  if (!displayName) throw new HttpError(400, "표시 이름을 입력해 주세요.", "VALIDATION_ERROR");
  if (role !== "super_admin" && role !== "manager") {
    throw new HttpError(400, "올바른 역할을 선택해 주세요.", "VALIDATION_ERROR");
  }

  if (target.role === "super_admin" && (role !== "super_admin" || !isActive)) {
    const adminCntRows = await db.sql<{ cnt: number }>`
      SELECT COUNT(*)::int AS cnt FROM users
      WHERE role = 'super_admin' AND is_active = TRUE AND id <> ${target.id}::uuid
    `;
    if (Number(adminCntRows[0]?.cnt ?? 0) === 0) {
      throw new HttpError(400, "최소 1명의 활성 최고 관리자가 유지되어야 합니다.", "LAST_ADMIN_PROTECTED");
    }
  }

  const deactivated = target.is_active && !isActive;
  const updated = await db.sql<UserRow>`
    UPDATE users
    SET display_name = ${displayName}, role = ${role}, is_active = ${isActive}, updated_at = NOW()
    WHERE id = ${target.id}::uuid
    RETURNING *
  `;

  if (deactivated) {
    await revokeUserSessions(target.id, null);
  }

  await addAudit({
    actorId: auth.user.id,
    action: deactivated ? "user.deactivate" : "user.update",
    targetType: "user",
    targetId: target.id,
    projectId: null,
    summary: `${displayName} 계정 정보 변경${deactivated ? " (비활성화 및 세션 철회)" : ""}`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(200, { user: toSafeUserDto(updated[0]) });
}

export async function handleResetUserPassword(
  req: Request,
  auth: AuthContext,
  context: Context,
  userId: string
): Promise<Response> {
  requireSuperAdmin(auth);
  if (!isUuid(userId)) throw new HttpError(404, "계정을 찾을 수 없습니다.", "NOT_FOUND");
  const body = await readJsonBody(req);
  const tempPassword = getStr(body, "temporaryPassword");

  if (!tempPassword || tempPassword.length < 8) {
    throw new HttpError(400, "임시 비밀번호는 8자 이상이어야 합니다.", "VALIDATION_ERROR");
  }

  const rows = await db.sql<UserRow>`SELECT * FROM users WHERE id = ${userId}::uuid LIMIT 1`;
  const target = rows[0];
  if (!target) throw new HttpError(404, "계정을 찾을 수 없습니다.", "NOT_FOUND");

  const pwHash = hashPassword(tempPassword);
  const updated = await db.sql<UserRow>`
    UPDATE users
    SET password_hash = ${pwHash}, must_change_password = TRUE, updated_at = NOW()
    WHERE id = ${target.id}::uuid
    RETURNING *
  `;

  await revokeUserSessions(target.id, null);
  await addAudit({
    actorId: auth.user.id,
    action: "user.reset_password",
    targetType: "user",
    targetId: target.id,
    projectId: null,
    summary: `${target.display_name} 비밀번호 재설정 및 세션 초기화`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(200, { ok: true, user: toSafeUserDto(updated[0]) });
}
