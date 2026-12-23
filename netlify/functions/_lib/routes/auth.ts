import type { Context } from "@netlify/functions";
import { addAudit, requireAuth, revokeUserSessions, toSafeUserDto, tryGetAuth, verifyCsrf } from "../auth.js";
import { hashPassword, randomTokenHex, verifyPassword } from "../crypto.js";
import { db, ensureBootstrapAdminIfNeeded } from "../db.js";
import {
  buildClearSessionCookie,
  buildSessionCookie,
  getClientIp,
  getStr,
  jsonResponse,
  readJsonBody,
  truncate
} from "../http.js";
import { HttpError, UserRow } from "../types.js";

const RATE_LIMIT_MAX_FAILURES = 5;
const RATE_LIMIT_WINDOW_MINUTES = 10;
const SESSION_TTL_SECONDS = 12 * 3600;

export async function handleMe(req: Request): Promise<Response> {
  const auth = await tryGetAuth(req);
  if (!auth) {
    return jsonResponse(200, { authenticated: false });
  }
  return jsonResponse(200, {
    authenticated: true,
    user: toSafeUserDto(auth.user),
    csrfToken: auth.session.csrf_token
  });
}

export async function handleLogin(req: Request, context: Context): Promise<Response> {
  await ensureBootstrapAdminIfNeeded();

  const body = await readJsonBody(req);
  const username = getStr(body, "username").trim();
  const password = getStr(body, "password");
  const ip = getClientIp(req, context);

  if (!username || !password) {
    throw new HttpError(400, "아이디와 비밀번호를 입력해 주세요.", "VALIDATION_ERROR");
  }

  const failRows = await db.sql<{ cnt: number }>`
    SELECT COUNT(*)::int AS cnt
    FROM login_attempts
    WHERE LOWER(username) = LOWER(${username})
      AND ip_address = ${ip}
      AND succeeded = FALSE
      AND attempted_at >= NOW() - (${RATE_LIMIT_WINDOW_MINUTES} * INTERVAL '1 minute')
  `;

  if (Number(failRows[0]?.cnt ?? 0) >= RATE_LIMIT_MAX_FAILURES) {
    throw new HttpError(429, "로그인 시도가 너무 많습니다. 10분 후 다시 시도해 주세요.", "RATE_LIMITED");
  }

  const userRows = await db.sql<UserRow>`
    SELECT * FROM users WHERE LOWER(username) = LOWER(${username}) LIMIT 1
  `;
  const user = userRows[0] || null;
  const valid = Boolean(user && user.is_active && verifyPassword(password, user.password_hash));

  await db.sql`
    INSERT INTO login_attempts (username, ip_address, succeeded)
    VALUES (${truncate(username, 64)}, ${truncate(ip, 64)}, ${valid})
  `;

  if (!valid || !user) {
    if (user && !user.is_active) {
      throw new HttpError(403, "비활성화된 계정입니다. 최고 관리자에게 문의해 주세요.", "ACCOUNT_DISABLED");
    }
    throw new HttpError(401, "아이디 또는 비밀번호가 올바르지 않습니다.", "INVALID_CREDENTIALS");
  }

  const sessionId = randomTokenHex(32);
  const csrfToken = randomTokenHex(24);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  const userAgent = truncate(req.headers.get("user-agent") || "", 250);

  await db.sql`
    INSERT INTO sessions (id, user_id, csrf_token, expires_at, ip_address, user_agent)
    VALUES (${sessionId}, ${user.id}::uuid, ${csrfToken}, ${expiresAt}::timestamptz, ${truncate(ip, 64)}, ${userAgent})
  `;

  await db.sql`UPDATE users SET last_login_at = NOW() WHERE id = ${user.id}::uuid`;
  user.last_login_at = new Date().toISOString();

  await addAudit({
    actorId: user.id,
    action: "auth.login",
    targetType: "user",
    targetId: user.id,
    projectId: null,
    summary: `${user.display_name} 로그인`,
    ip
  });

  return jsonResponse(
    200,
    { user: toSafeUserDto(user), csrfToken },
    undefined,
    [buildSessionCookie(sessionId, SESSION_TTL_SECONDS)]
  );
}

export async function handleLogout(req: Request, context: Context): Promise<Response> {
  const auth = await tryGetAuth(req);
  if (auth) {
    verifyCsrf(req, auth);
    await db.sql`UPDATE sessions SET revoked_at = NOW() WHERE id = ${auth.session.id}`;
    await addAudit({
      actorId: auth.user.id,
      action: "auth.logout",
      targetType: "user",
      targetId: auth.user.id,
      projectId: null,
      summary: `${auth.user.display_name} 로그아웃`,
      ip: getClientIp(req, context)
    });
  }
  return jsonResponse(200, { ok: true }, undefined, [buildClearSessionCookie()]);
}

export async function handleChangePassword(req: Request, context: Context): Promise<Response> {
  const auth = await requireAuth(req, true);
  verifyCsrf(req, auth);

  const body = await readJsonBody(req);
  const currentPassword = getStr(body, "currentPassword");
  const newPassword = getStr(body, "newPassword");

  if (!currentPassword || !newPassword) {
    throw new HttpError(400, "현재 비밀번호와 새 비밀번호를 모두 입력해 주세요.", "VALIDATION_ERROR");
  }
  if (newPassword.length < 8) {
    throw new HttpError(400, "새 비밀번호는 8자 이상이어야 합니다.", "VALIDATION_ERROR");
  }
  if (currentPassword === newPassword) {
    throw new HttpError(400, "새 비밀번호는 기존 비밀번호와 달라야 합니다.", "VALIDATION_ERROR");
  }

  const rows = await db.sql<UserRow>`SELECT * FROM users WHERE id = ${auth.user.id}::uuid LIMIT 1`;
  const user = rows[0];
  if (!user || !verifyPassword(currentPassword, user.password_hash)) {
    throw new HttpError(400, "현재 비밀번호가 일치하지 않습니다.", "INVALID_PASSWORD");
  }

  const newHash = hashPassword(newPassword);
  const updated = await db.sql<UserRow>`
    UPDATE users
    SET password_hash = ${newHash}, must_change_password = FALSE, updated_at = NOW()
    WHERE id = ${user.id}::uuid
    RETURNING *
  `;

  await revokeUserSessions(user.id, auth.session.id);
  await addAudit({
    actorId: user.id,
    action: "auth.change_password",
    targetType: "user",
    targetId: user.id,
    projectId: null,
    summary: `${user.display_name} 비밀번호 변경 완료`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(200, {
    ok: true,
    user: toSafeUserDto(updated[0] || { ...user, must_change_password: false })
  });
}
