import { getDatabase } from "@netlify/database";
import { hashPassword } from "./crypto.js";
import { getEnv } from "./http.js";
import { HttpError } from "./types.js";

export const db = getDatabase();

let bootstrapVerified = false;

/**
 * Ensures an initial super_admin exists when the users table is empty.
 * Requires DARAM_BOOTSTRAP_ADMIN_PASSWORD (>= 8 chars) via Netlify Secret env var.
 * Never seeds hardcoded passwords or demo accounts into a hosted database.
 */
export async function ensureBootstrapAdminIfNeeded(): Promise<void> {
  if (bootstrapVerified) return;

  const countRows = await db.sql<{ cnt: number }>`SELECT COUNT(*)::int AS cnt FROM users`;
  const userCount = Number(countRows[0]?.cnt ?? 0);
  if (userCount > 0) {
    bootstrapVerified = true;
    return;
  }

  const envAdminPw = getEnv("DARAM_BOOTSTRAP_ADMIN_PASSWORD");
  if (!envAdminPw || envAdminPw.length < 8) {
    throw new HttpError(
      503,
      "초기 관리자 계정이 생성되지 않았습니다. 환경변수 DARAM_BOOTSTRAP_ADMIN_PASSWORD(8자 이상)를 설정한 뒤 다시 시도해 주세요.",
      "BOOTSTRAP_REQUIRED"
    );
  }

  const mustChange = getEnv("DARAM_BOOTSTRAP_MUST_CHANGE").toLowerCase() !== "false";
  const passwordHash = hashPassword(envAdminPw);

  await db.sql`
    INSERT INTO users (username, display_name, role, password_hash, is_active, must_change_password)
    VALUES ('admin', '최고 관리자', 'super_admin', ${passwordHash}, TRUE, ${mustChange})
    ON CONFLICT (username) DO NOTHING
  `;

  bootstrapVerified = true;
}
