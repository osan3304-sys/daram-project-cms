import type { Config, Context } from "@netlify/functions";
import { requireAuth, verifyCsrf } from "./_lib/auth.js";
import { jsonResponse } from "./_lib/http.js";
import { handleChangePassword, handleLogin, handleLogout, handleMe } from "./_lib/routes/auth.js";
import {
  handleCreateComment,
  handleDeleteAttachment,
  handleDeleteOrRestoreComment,
  handleDownloadAttachment,
  handleUpdateComment,
  handleUploadAttachments
} from "./_lib/routes/comments-attachments.js";
import {
  handleCreateCredential,
  handleDeleteCredential,
  handleRevealCredential,
  handleUpdateCredential
} from "./_lib/routes/credentials.js";
import { handleDashboard } from "./_lib/routes/dashboard.js";
import {
  handleArchiveProject,
  handleCreateProject,
  handleGetProject,
  handleListProjects,
  handleRevealHostingPassword,
  handleUpdateProject,
  handleUpdateProjectAccess
} from "./_lib/routes/projects.js";
import {
  handleCreateUser,
  handleListUsers,
  handleResetUserPassword,
  handleUpdateUser
} from "./_lib/routes/users.js";
import { HttpError } from "./_lib/types.js";

function isMutatingMethod(method: string): boolean {
  return method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE";
}

async function routeApi(req: Request, context: Context): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const method = req.method.toUpperCase();

  if (path === "/api/health" && method === "GET") {
    return jsonResponse(200, {
      ok: true,
      service: "DARAM Project CMS",
      version: "1.0.0",
      runtime: "netlify-functions"
    });
  }

  if (path === "/api/auth/login" && method === "POST") return handleLogin(req, context);
  if (path === "/api/auth/me" && method === "GET") return handleMe(req);
  if (path === "/api/auth/logout" && method === "POST") return handleLogout(req, context);
  if (path === "/api/auth/change-password" && method === "POST") return handleChangePassword(req, context);
  if (path.startsWith("/api/auth/")) {
    throw new HttpError(404, "지원하지 않는 인증 경로입니다.", "NOT_FOUND");
  }

  // All remaining endpoints require an authenticated session with initial password already changed
  const auth = await requireAuth(req, false);
  if (isMutatingMethod(method)) {
    verifyCsrf(req, auth);
  }

  if (path === "/api/dashboard" && method === "GET") return handleDashboard(req, auth);

  if (path === "/api/projects" && method === "GET") return handleListProjects(req, auth);
  if (path === "/api/projects" && method === "POST") return handleCreateProject(req, auth, context);

  let m: RegExpMatchArray | null;

  m = path.match(/^\/api\/projects\/([^/]+)$/);
  if (m) {
    const pid = decodeURIComponent(m[1]);
    if (method === "GET") return handleGetProject(auth, pid);
    if (method === "PUT") return handleUpdateProject(req, auth, context, pid);
  }

  m = path.match(/^\/api\/projects\/([^/]+)\/archive$/);
  if (m && method === "POST") return handleArchiveProject(req, auth, context, decodeURIComponent(m[1]));

  m = path.match(/^\/api\/projects\/([^/]+)\/access$/);
  if (m && method === "PUT") return handleUpdateProjectAccess(req, auth, context, decodeURIComponent(m[1]));

  m = path.match(/^\/api\/projects\/([^/]+)\/credentials$/);
  if (m && method === "POST") return handleCreateCredential(req, auth, context, decodeURIComponent(m[1]));

  m = path.match(/^\/api\/projects\/([^/]+)\/credentials\/([^/]+)$/);
  if (m) {
    const pid = decodeURIComponent(m[1]);
    const cid = decodeURIComponent(m[2]);
    if (method === "PUT") return handleUpdateCredential(req, auth, context, pid, cid);
    if (method === "DELETE") return handleDeleteCredential(req, auth, context, pid, cid);
  }

  m = path.match(/^\/api\/projects\/([^/]+)\/credentials\/([^/]+)\/reveal$/);
  if (m && method === "POST") {
    return handleRevealCredential(req, auth, context, decodeURIComponent(m[1]), decodeURIComponent(m[2]));
  }

  m = path.match(/^\/api\/projects\/([^/]+)\/hosting-password\/reveal$/);
  if (m && method === "POST") return handleRevealHostingPassword(auth, decodeURIComponent(m[1]));

  m = path.match(/^\/api\/projects\/([^/]+)\/comments$/);
  if (m && method === "POST") return handleCreateComment(req, auth, context, decodeURIComponent(m[1]));

  m = path.match(/^\/api\/projects\/([^/]+)\/comments\/([^/]+)$/);
  if (m && method === "PUT") {
    return handleUpdateComment(req, auth, context, decodeURIComponent(m[1]), decodeURIComponent(m[2]));
  }

  m = path.match(/^\/api\/projects\/([^/]+)\/comments\/([^/]+)\/delete$/);
  if (m && method === "POST") {
    return handleDeleteOrRestoreComment(req, auth, context, decodeURIComponent(m[1]), decodeURIComponent(m[2]), true);
  }

  m = path.match(/^\/api\/projects\/([^/]+)\/comments\/([^/]+)\/restore$/);
  if (m && method === "POST") {
    return handleDeleteOrRestoreComment(req, auth, context, decodeURIComponent(m[1]), decodeURIComponent(m[2]), false);
  }

  m = path.match(/^\/api\/projects\/([^/]+)\/attachments$/);
  if (m && method === "POST") return handleUploadAttachments(req, auth, context, decodeURIComponent(m[1]));

  m = path.match(/^\/api\/attachments\/([^/]+)\/download$/);
  if (m && method === "GET") return handleDownloadAttachment(auth, context, decodeURIComponent(m[1]));

  m = path.match(/^\/api\/attachments\/([^/]+)$/);
  if (m && method === "DELETE") return handleDeleteAttachment(req, auth, context, decodeURIComponent(m[1]));

  // Users (Super Admin only)
  if (path === "/api/users" && method === "GET") return handleListUsers(auth);
  if (path === "/api/users" && method === "POST") return handleCreateUser(req, auth, context);

  m = path.match(/^\/api\/users\/([^/]+)$/);
  if (m && method === "PUT") return handleUpdateUser(req, auth, context, decodeURIComponent(m[1]));

  m = path.match(/^\/api\/users\/([^/]+)\/reset-password$/);
  if (m && method === "POST") return handleResetUserPassword(req, auth, context, decodeURIComponent(m[1]));

  throw new HttpError(404, "요청한 API 경로를 찾을 수 없습니다.", "NOT_FOUND");
}

export default async (req: Request, context: Context): Promise<Response> => {
  try {
    return await routeApi(req, context);
  } catch (err) {
    if (err instanceof HttpError) {
      return jsonResponse(err.statusCode, { error: err.message, code: err.code });
    }
    console.error("[DARAM CMS API ERROR]", err instanceof Error ? err.message : "Unexpected error");
    return jsonResponse(500, {
      error: "서버 처리 중 오류가 발생했습니다.",
      code: "INTERNAL_ERROR"
    });
  }
};

export const config: Config = {
  path: "/api/*"
};
