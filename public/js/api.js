// Centralized API client with HttpOnly cookie auth + CSRF token header + AbortSignal support

let csrfToken = "";
let authEventListener = null;

export function setCsrfToken(token) {
  csrfToken = token || "";
}

export function onAuthEvent(handler) {
  authEventListener = handler;
}

export async function apiRequest(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const headers = { ...(options.headers || {}) };

  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json; charset=utf-8";
  }
  if (method !== "GET" && method !== "HEAD" && csrfToken) {
    headers["X-CSRF-Token"] = csrfToken;
  }

  let res;
  try {
    res = await fetch(path, {
      method,
      credentials: "same-origin",
      headers,
      signal: options.signal,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined
    });
  } catch (e) {
    if (e && e.name === "AbortError") throw e;
    throw new Error("서버와 연결할 수 없습니다. 로컬 서버 실행 상태를 확인해 주세요.");
  }

  let data = null;
  const ct = res.headers.get("Content-Type") || "";
  if (ct.includes("application/json")) {
    data = await res.json();
  }

  if (!res.ok) {
    const code = data && data.code ? data.code : "HTTP_ERROR";
    if ((res.status === 401 || code === "PASSWORD_CHANGE_REQUIRED") && authEventListener && !options.skipAuthEvent) {
      authEventListener(code);
    }
    const err = new Error((data && data.error) || `요청 처리에 실패했습니다 (${res.status}).`);
    err.status = res.status;
    err.code = code;
    throw err;
  }

  return data;
}

function toQueryString(params) {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
  });
  const str = qs.toString();
  return str ? `?${str}` : "";
}

export const api = {
  me: () => apiRequest("/api/auth/me", { skipAuthEvent: true }),
  login: (username, password) => apiRequest("/api/auth/login", { method: "POST", body: { username, password }, skipAuthEvent: true }),
  logout: () => apiRequest("/api/auth/logout", { method: "POST", skipAuthEvent: true }),
  changePassword: (currentPassword, newPassword) =>
    apiRequest("/api/auth/change-password", { method: "POST", body: { currentPassword, newPassword }, skipAuthEvent: true }),

  dashboard: (params, reqOpts = {}) => apiRequest(`/api/dashboard${toQueryString(params)}`, reqOpts),

  listProjects: (params, reqOpts = {}) => apiRequest(`/api/projects${toQueryString(params)}`, reqOpts),
  createProject: (payload) => apiRequest("/api/projects", { method: "POST", body: payload }),
  getProject: (id) => apiRequest(`/api/projects/${encodeURIComponent(id)}`),
  updateProject: (id, payload) => apiRequest(`/api/projects/${encodeURIComponent(id)}`, { method: "PUT", body: payload }),
  archiveProject: (id, archived) => apiRequest(`/api/projects/${encodeURIComponent(id)}/archive`, { method: "POST", body: { archived } }),
  updateProjectAccess: (id, entries) => apiRequest(`/api/projects/${encodeURIComponent(id)}/access`, { method: "PUT", body: { entries } }),

  createCredential: (projectId, payload) =>
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}/credentials`, { method: "POST", body: payload }),
  updateCredential: (projectId, credId, payload) =>
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}/credentials/${encodeURIComponent(credId)}`, { method: "PUT", body: payload }),
  deleteCredential: (projectId, credId) =>
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}/credentials/${encodeURIComponent(credId)}`, { method: "DELETE" }),
  revealCredential: (projectId, credId) =>
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}/credentials/${encodeURIComponent(credId)}/reveal`, { method: "POST" }),
  revealHostingPassword: (projectId) =>
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}/hosting-password/reveal`, { method: "POST" }),

  createComment: (projectId, body) =>
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}/comments`, { method: "POST", body: { body } }),
  updateComment: (projectId, commentId, body) =>
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}/comments/${encodeURIComponent(commentId)}`, { method: "PUT", body: { body } }),
  deleteComment: (projectId, commentId) =>
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}/comments/${encodeURIComponent(commentId)}/delete`, { method: "POST" }),
  restoreComment: (projectId, commentId) =>
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}/comments/${encodeURIComponent(commentId)}/restore`, { method: "POST" }),

  uploadAttachments: (projectId, payload) =>
    apiRequest(`/api/projects/${encodeURIComponent(projectId)}/attachments`, { method: "POST", body: payload }),
  deleteAttachment: (attachmentId) =>
    apiRequest(`/api/attachments/${encodeURIComponent(attachmentId)}`, { method: "DELETE" }),

  listUsers: () => apiRequest("/api/users"),
  createUser: (payload) => apiRequest("/api/users", { method: "POST", body: payload }),
  updateUser: (id, payload) => apiRequest(`/api/users/${encodeURIComponent(id)}`, { method: "PUT", body: payload }),
  resetUserPassword: (id, temporaryPassword) =>
    apiRequest(`/api/users/${encodeURIComponent(id)}/reset-password`, { method: "POST", body: { temporaryPassword } })
};
