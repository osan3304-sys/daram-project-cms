import { fixedTimeEqualsStr } from "./crypto.js";
import { db } from "./db.js";
import { getCookie, toIsoTimestamp } from "./http.js";
import { AuthContext, HttpError, ProjectRow, SessionRow, UserRow } from "./types.js";

interface SessionJoinRow extends SessionRow {
  u_id: string;
  u_username: string;
  u_display_name: string;
  u_role: "super_admin" | "manager";
  u_password_hash: string;
  u_is_active: boolean;
  u_must_change_password: boolean;
  u_last_login_at: string | Date | null;
  u_created_by: string | null;
  u_created_at: string | Date;
  u_updated_at: string | Date;
}

export async function tryGetAuth(req: Request): Promise<AuthContext | null> {
  const sid = getCookie(req, "daram_sid");
  if (!sid) return null;

  const rows = await db.sql<SessionJoinRow>`
    SELECT
      s.id, s.user_id, s.csrf_token, s.expires_at, s.revoked_at, s.ip_address, s.user_agent, s.created_at,
      u.id AS u_id, u.username AS u_username, u.display_name AS u_display_name,
      u.role AS u_role, u.password_hash AS u_password_hash, u.is_active AS u_is_active,
      u.must_change_password AS u_must_change_password, u.last_login_at AS u_last_login_at,
      u.created_by AS u_created_by, u.created_at AS u_created_at, u.updated_at AS u_updated_at
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.id = ${sid} AND s.revoked_at IS NULL
    LIMIT 1
  `;

  const row = rows[0];
  if (!row) return null;

  const expTime = new Date(row.expires_at).getTime();
  if (Number.isNaN(expTime) || expTime < Date.now() || !row.u_is_active) {
    await db.sql`UPDATE sessions SET revoked_at = NOW() WHERE id = ${sid} AND revoked_at IS NULL`;
    return null;
  }

  const user: UserRow = {
    id: row.u_id,
    username: row.u_username,
    display_name: row.u_display_name,
    role: row.u_role,
    password_hash: row.u_password_hash,
    is_active: row.u_is_active,
    must_change_password: row.u_must_change_password,
    last_login_at: row.u_last_login_at,
    created_by: row.u_created_by,
    created_at: row.u_created_at,
    updated_at: row.u_updated_at
  };

  const session: SessionRow = {
    id: row.id,
    user_id: row.user_id,
    csrf_token: row.csrf_token,
    expires_at: row.expires_at,
    revoked_at: row.revoked_at,
    ip_address: row.ip_address,
    user_agent: row.user_agent,
    created_at: row.created_at
  };

  return { user, session };
}

export async function requireAuth(req: Request, allowMustChangePassword = false): Promise<AuthContext> {
  const auth = await tryGetAuth(req);
  if (!auth) throw new HttpError(401, "로그인이 필요합니다.", "UNAUTHORIZED");
  if (!allowMustChangePassword && auth.user.must_change_password) {
    throw new HttpError(403, "초기 비밀번호를 먼저 변경해 주세요.", "PASSWORD_CHANGE_REQUIRED");
  }
  return auth;
}

export function requireSuperAdmin(auth: AuthContext): void {
  if (auth.user.role !== "super_admin") {
    throw new HttpError(403, "최고 관리자 권한이 필요합니다.", "FORBIDDEN");
  }
}

export function verifyCsrf(req: Request, auth: AuthContext): void {
  const headerToken = req.headers.get("x-csrf-token") || "";
  if (!headerToken || !fixedTimeEqualsStr(headerToken, auth.session.csrf_token)) {
    throw new HttpError(
      403,
      "보안 토큰(CSRF) 검증에 실패했습니다. 페이지를 새로고침 후 다시 시도해 주세요.",
      "CSRF_INVALID"
    );
  }

  const origin = req.headers.get("origin");
  if (origin) {
    const reqUrl = new URL(req.url);
    const expectedOrigin = `${reqUrl.protocol}//${reqUrl.host}`;
    if (origin.toLowerCase() !== expectedOrigin.toLowerCase()) {
      throw new HttpError(403, "허용되지 않은 요청 출처입니다.", "ORIGIN_MISMATCH");
    }
  }
}

export async function revokeUserSessions(userId: string, exceptSessionId?: string | null): Promise<void> {
  if (exceptSessionId) {
    await db.sql`
      UPDATE sessions
      SET revoked_at = NOW()
      WHERE user_id = ${userId}::uuid AND revoked_at IS NULL AND id <> ${exceptSessionId}
    `;
  } else {
    await db.sql`
      UPDATE sessions
      SET revoked_at = NOW()
      WHERE user_id = ${userId}::uuid AND revoked_at IS NULL
    `;
  }
}

export async function addAudit(params: {
  actorId: string | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  projectId?: string | null;
  summary: string;
  ip: string;
}): Promise<void> {
  // NEVER write plaintext passwords or secrets into audit_log!
  await db.sql`
    INSERT INTO audit_log (actor_id, action, target_type, target_id, project_id, summary, ip_address)
    VALUES (
      ${params.actorId}::uuid,
      ${params.action},
      ${params.targetType},
      ${params.targetId ?? null}::uuid,
      ${params.projectId ?? null}::uuid,
      ${params.summary},
      ${params.ip}
    )
  `;
}

export async function canAccessProject(user: UserRow, proj: ProjectRow): Promise<boolean> {
  if (user.role === "super_admin") return true;
  if (proj.assignee_id === user.id) return true;
  const rows = await db.sql<{ ok: number }>`
    SELECT 1 AS ok FROM project_access
    WHERE project_id = ${proj.id}::uuid AND user_id = ${user.id}::uuid
    LIMIT 1
  `;
  return rows.length > 0;
}

export async function canEditProject(user: UserRow, proj: ProjectRow): Promise<boolean> {
  if (user.role === "super_admin") return true;
  const rows = await db.sql<{ can_edit: boolean }>`
    SELECT can_edit FROM project_access
    WHERE project_id = ${proj.id}::uuid AND user_id = ${user.id}::uuid
    LIMIT 1
  `;
  if (rows.length > 0) return Boolean(rows[0].can_edit);
  return proj.assignee_id === user.id;
}

export async function canViewCredentials(user: UserRow, proj: ProjectRow): Promise<boolean> {
  if (user.role === "super_admin") return true;
  const rows = await db.sql<{ can_view_credentials: boolean }>`
    SELECT can_view_credentials FROM project_access
    WHERE project_id = ${proj.id}::uuid AND user_id = ${user.id}::uuid
    LIMIT 1
  `;
  return rows.length > 0 && Boolean(rows[0].can_view_credentials);
}

export async function ensureProjectAccess(
  projectId: string,
  userId: string,
  canEdit: boolean,
  canViewCredentialsFlag: boolean,
  grantedBy: string
): Promise<void> {
  await db.sql`
    INSERT INTO project_access (project_id, user_id, can_edit, can_view_credentials, granted_by)
    VALUES (${projectId}::uuid, ${userId}::uuid, ${canEdit}, ${canViewCredentialsFlag}, ${grantedBy}::uuid)
    ON CONFLICT (project_id, user_id) DO NOTHING
  `;
}

export function toSafeUserDto(u: UserRow): Record<string, unknown> {
  return {
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    role: u.role,
    roleLabel: u.role === "super_admin" ? "최고 관리자" : "담당자",
    isActive: u.is_active,
    mustChangePassword: u.must_change_password,
    lastLoginAt: toIsoTimestamp(u.last_login_at),
    createdAt: toIsoTimestamp(u.created_at)
  };
}

export async function getAssignableUsers(): Promise<Array<Record<string, unknown>>> {
  const rows = await db.sql<{ id: string; username: string; display_name: string; role: string }>`
    SELECT id, username, display_name, role
    FROM users
    WHERE is_active = TRUE
    ORDER BY display_name ASC
  `;
  return rows.map((u) => ({
    id: u.id,
    username: u.username,
    displayName: u.display_name,
    role: u.role
  }));
}

export async function getScopedFilterUsers(
  viewer: UserRow,
  accessibleAssigneeIds: Set<string>
): Promise<Array<Record<string, unknown>>> {
  if (viewer.role === "super_admin") return getAssignableUsers();
  const allowed = new Set(accessibleAssigneeIds);
  allowed.add(viewer.id);
  const allActive = await getAssignableUsers();
  return allActive.filter((u) => allowed.has(String(u.id)));
}
