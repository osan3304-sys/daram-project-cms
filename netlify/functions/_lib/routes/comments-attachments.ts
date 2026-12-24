import { randomUUID } from "node:crypto";
import type { Context } from "@netlify/functions";
import { addAudit, canAccessProject, canEditProject } from "../auth.js";
import { getAttachmentsStore } from "../blobs.js";
import { db } from "../db.js";
import {
  getClientIp,
  getStr,
  isUuid,
  jsonResponse,
  readJsonBody,
  toIsoTimestamp,
  truncate
} from "../http.js";
import { AttachmentRow, AuthContext, CommentRow, HttpError, ProjectRow } from "../types.js";

// Netlify Functions buffered request body limit is 6 MB (~4.5 MB raw binary when Base64-encoded).
// Cap total decoded upload payload at 4 MB per request to prevent silent 413 failures.
const MAX_NETLIFY_UPLOAD_BYTES = 4 * 1024 * 1024;
const MAX_FILES_PER_UPLOAD = 5;

const ALLOWED_EXTENSIONS = new Set([
  ".png", ".jpg", ".jpeg", ".gif", ".webp", ".pdf",
  ".txt", ".md", ".csv", ".json", ".xml",
  ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".hwp", ".hwpx",
  ".zip"
]);

function safeBasename(raw: string): string {
  const cleaned = raw.replace(/\\/g, "/");
  const idx = cleaned.lastIndexOf("/");
  return idx >= 0 ? cleaned.slice(idx + 1) : cleaned;
}

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot <= 0) return "";
  return filename.slice(dot).toLowerCase();
}

async function buildCommentDto(
  c: CommentRow,
  viewer: AuthContext["user"],
  canEditProj = true
): Promise<Record<string, unknown>> {
  const [authorRows, attRows] = await Promise.all([
    db.sql<{ display_name: string; role: string }>`SELECT display_name, role FROM users WHERE id = ${c.author_id}::uuid LIMIT 1`,
    db.sql<AttachmentRow>`SELECT * FROM attachments WHERE comment_id = ${c.id}::uuid AND is_deleted = FALSE ORDER BY created_at ASC`
  ]);
  const author = authorRows[0];
  const isSuperAdmin = viewer.role === "super_admin";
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
    canEdit: !c.is_deleted && canEditProj && c.author_id === viewer.id,
    canDelete: !c.is_deleted && (isSuperAdmin || (canEditProj && c.author_id === viewer.id)),
    canRestore: c.is_deleted && (isSuperAdmin || (canEditProj && c.author_id === viewer.id)),
    attachments: attRows.map((a) => ({
      id: a.id,
      projectId: a.project_id,
      commentId: a.comment_id,
      uploaderId: a.uploader_id,
      originalFilename: a.original_filename,
      mimeType: a.mime_type,
      sizeBytes: Number(a.size_bytes),
      downloadUrl: `/api/attachments/${a.id}/download`,
      createdAt: toIsoTimestamp(a.created_at)
    })),
    createdAt: toIsoTimestamp(c.created_at)
  };
}

export async function handleCreateComment(
  req: Request,
  auth: AuthContext,
  context: Context,
  projectId: string
): Promise<Response> {
  if (!isUuid(projectId)) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  const body = await readJsonBody(req);
  const text = getStr(body, "body").trim();
  if (!text) throw new HttpError(400, "댓글 내용을 입력해 주세요.", "VALIDATION_ERROR");
  if (text.length > 5000) throw new HttpError(400, "댓글은 5,000자 이내로 입력해 주세요.", "VALIDATION_ERROR");

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  if (!(await canEditProject(auth.user, proj))) {
    throw new HttpError(403, "이 프로젝트에 댓글을 작성할 권한이 없습니다.", "FORBIDDEN");
  }

  const rows = await db.sql<CommentRow>`
    INSERT INTO comments (project_id, author_id, body)
    VALUES (${proj.id}::uuid, ${auth.user.id}::uuid, ${text})
    RETURNING *
  `;
  const comment = rows[0];

  await db.sql`UPDATE projects SET updated_at = NOW() WHERE id = ${proj.id}::uuid`;
  await addAudit({
    actorId: auth.user.id,
    action: "comment.create",
    targetType: "comment",
    targetId: comment.id,
    projectId: proj.id,
    summary: `${proj.name}에 작업 댓글 등록`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(201, { comment: await buildCommentDto(comment, auth.user) });
}

export async function handleUpdateComment(
  req: Request,
  auth: AuthContext,
  context: Context,
  projectId: string,
  commentId: string
): Promise<Response> {
  if (!isUuid(projectId) || !isUuid(commentId)) {
    throw new HttpError(404, "댓글을 찾을 수 없습니다.", "NOT_FOUND");
  }
  const body = await readJsonBody(req);
  const text = getStr(body, "body").trim();
  if (!text) throw new HttpError(400, "댓글 내용을 입력해 주세요.", "VALIDATION_ERROR");
  if (text.length > 5000) throw new HttpError(400, "댓글은 5,000자 이내로 입력해 주세요.", "VALIDATION_ERROR");

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  if (!(await canEditProject(auth.user, proj))) throw new HttpError(403, "권한이 없습니다.", "FORBIDDEN");

  const cRows = await db.sql<CommentRow>`
    SELECT * FROM comments WHERE id = ${commentId}::uuid AND project_id = ${proj.id}::uuid LIMIT 1
  `;
  const comment = cRows[0];
  if (!comment || comment.is_deleted) throw new HttpError(404, "댓글을 찾을 수 없습니다.", "NOT_FOUND");
  if (comment.author_id !== auth.user.id) {
    throw new HttpError(403, "본인이 작성한 댓글만 수정할 수 있습니다.", "FORBIDDEN");
  }

  const updated = await db.sql<CommentRow>`
    UPDATE comments
    SET body = ${text}, is_edited = TRUE, edited_at = NOW(), updated_at = NOW()
    WHERE id = ${comment.id}::uuid
    RETURNING *
  `;
  await db.sql`UPDATE projects SET updated_at = NOW() WHERE id = ${proj.id}::uuid`;
  await addAudit({
    actorId: auth.user.id,
    action: "comment.update",
    targetType: "comment",
    targetId: comment.id,
    projectId: proj.id,
    summary: `${proj.name} 작업 댓글 수정`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(200, { comment: await buildCommentDto(updated[0], auth.user) });
}

export async function handleDeleteOrRestoreComment(
  req: Request,
  auth: AuthContext,
  context: Context,
  projectId: string,
  commentId: string,
  deleteFlag: boolean
): Promise<Response> {
  if (!isUuid(projectId) || !isUuid(commentId)) {
    throw new HttpError(404, "댓글을 찾을 수 없습니다.", "NOT_FOUND");
  }

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  if (!(await canEditProject(auth.user, proj))) throw new HttpError(403, "권한이 없습니다.", "FORBIDDEN");

  const cRows = await db.sql<CommentRow>`
    SELECT * FROM comments WHERE id = ${commentId}::uuid AND project_id = ${proj.id}::uuid LIMIT 1
  `;
  const comment = cRows[0];
  if (!comment) throw new HttpError(404, "댓글을 찾을 수 없습니다.", "NOT_FOUND");
  if (comment.author_id !== auth.user.id && auth.user.role !== "super_admin") {
    throw new HttpError(403, "댓글을 삭제/복구할 권한이 없습니다.", "FORBIDDEN");
  }

  const updated = await db.sql<CommentRow>`
    UPDATE comments
    SET
      is_deleted = ${deleteFlag},
      deleted_at = ${deleteFlag ? new Date().toISOString() : null}::timestamptz,
      deleted_by = ${deleteFlag ? auth.user.id : null}::uuid,
      updated_at = NOW()
    WHERE id = ${comment.id}::uuid
    RETURNING *
  `;

  await addAudit({
    actorId: auth.user.id,
    action: deleteFlag ? "comment.delete" : "comment.restore",
    targetType: "comment",
    targetId: comment.id,
    projectId: proj.id,
    summary: `${proj.name}${deleteFlag ? " 작업 댓글 삭제" : " 작업 댓글 복구"}`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(200, { comment: await buildCommentDto(updated[0], auth.user) });
}

export async function handleUploadAttachments(
  req: Request,
  auth: AuthContext,
  context: Context,
  projectId: string
): Promise<Response> {
  if (!isUuid(projectId)) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  const body = await readJsonBody(req);
  const commentId = getStr(body, "commentId").trim();
  const files = Array.isArray(body.files) ? body.files : [];

  if (files.length === 0) throw new HttpError(400, "업로드할 파일을 선택해 주세요.", "VALIDATION_ERROR");
  if (files.length > MAX_FILES_PER_UPLOAD) {
    throw new HttpError(400, `한 번에 최대 ${MAX_FILES_PER_UPLOAD}개까지 첨부할 수 있습니다.`, "VALIDATION_ERROR");
  }

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${projectId}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj) throw new HttpError(404, "프로젝트를 찾을 수 없습니다.", "NOT_FOUND");
  if (!(await canEditProject(auth.user, proj))) {
    throw new HttpError(403, "이 프로젝트에 파일을 첨부할 권한이 없습니다.", "FORBIDDEN");
  }

  let validCommentId: string | null = null;
  if (commentId) {
    if (!isUuid(commentId)) throw new HttpError(400, "대상 댓글을 찾을 수 없습니다.", "VALIDATION_ERROR");
    const cRows = await db.sql<{ id: string }>`
      SELECT id FROM comments WHERE id = ${commentId}::uuid AND project_id = ${proj.id}::uuid LIMIT 1
    `;
    if (cRows.length === 0) throw new HttpError(400, "대상 댓글을 찾을 수 없습니다.", "VALIDATION_ERROR");
    validCommentId = commentId;
  }

  const parsedFiles: Array<{ origName: string; mime: string; bytes: Buffer }> = [];
  let totalDecodedBytes = 0;

  for (const rawFile of files) {
    if (!rawFile || typeof rawFile !== "object") continue;
    const f = rawFile as Record<string, unknown>;
    const origName = safeBasename(getStr(f, "filename").trim());
    const mime = getStr(f, "mimeType").trim() || "application/octet-stream";
    const dataB64 = getStr(f, "dataBase64").trim();

    if (!origName || !dataB64) {
      throw new HttpError(400, "파일 이름과 데이터가 필요합니다.", "VALIDATION_ERROR");
    }
    const ext = getExtension(origName);
    if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
      throw new HttpError(400, `허용되지 않는 파일 형식입니다: ${origName}`, "FILE_TYPE_NOT_ALLOWED");
    }

    const bytes = Buffer.from(dataB64, "base64");
    if (bytes.length === 0 || bytes.length > MAX_NETLIFY_UPLOAD_BYTES) {
      throw new HttpError(
        400,
        `Netlify Functions 업로드 제한으로 파일당 최대 4MB 이하만 허용됩니다: ${origName}`,
        "FILE_TOO_LARGE"
      );
    }
    totalDecodedBytes += bytes.length;
    if (totalDecodedBytes > MAX_NETLIFY_UPLOAD_BYTES) {
      throw new HttpError(
        400,
        "Netlify Functions 요청 크기 제한으로 한 번의 업로드 합계는 4MB 이하만 허용됩니다.",
        "FILE_TOO_LARGE"
      );
    }

    parsedFiles.push({ origName, mime, bytes });
  }

  const store = getAttachmentsStore(context);
  const created: Array<Record<string, unknown>> = [];

  for (const pf of parsedFiles) {
    const storageKey = `${proj.id}/${randomUUID()}.bin`;
    const arrayBuf = new ArrayBuffer(pf.bytes.length);
    new Uint8Array(arrayBuf).set(pf.bytes);
    await store.set(storageKey, arrayBuf, {
      metadata: {
        projectId: proj.id,
        originalFilename: truncate(pf.origName, 200),
        mimeType: truncate(pf.mime, 120)
      }
    });

    const rows = await db.sql<AttachmentRow>`
      INSERT INTO attachments (project_id, comment_id, uploader_id, original_filename, storage_key, mime_type, size_bytes)
      VALUES (
        ${proj.id}::uuid,
        ${validCommentId}::uuid,
        ${auth.user.id}::uuid,
        ${truncate(pf.origName, 200)},
        ${storageKey},
        ${truncate(pf.mime, 120)},
        ${pf.bytes.length}
      )
      RETURNING *
    `;
    const att = rows[0];
    created.push({
      id: att.id,
      projectId: att.project_id,
      commentId: att.comment_id,
      uploaderId: att.uploader_id,
      uploaderName: auth.user.display_name,
      originalFilename: att.original_filename,
      mimeType: att.mime_type,
      sizeBytes: Number(att.size_bytes),
      downloadUrl: `/api/attachments/${att.id}/download`,
      createdAt: toIsoTimestamp(att.created_at)
    });
  }

  await db.sql`UPDATE projects SET updated_at = NOW() WHERE id = ${proj.id}::uuid`;
  await addAudit({
    actorId: auth.user.id,
    action: "attachment.upload",
    targetType: "project",
    targetId: proj.id,
    projectId: proj.id,
    summary: `${proj.name} 파일 ${created.length}건 첨부`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(201, { attachments: created });
}

export async function handleDownloadAttachment(
  auth: AuthContext,
  context: Context,
  attachmentId: string
): Promise<Response> {
  if (!isUuid(attachmentId)) throw new HttpError(404, "첨부파일을 찾을 수 없습니다.", "NOT_FOUND");

  const attRows = await db.sql<AttachmentRow>`
    SELECT * FROM attachments WHERE id = ${attachmentId}::uuid AND is_deleted = FALSE LIMIT 1
  `;
  const att = attRows[0];
  if (!att) throw new HttpError(404, "첨부파일을 찾을 수 없습니다.", "NOT_FOUND");

  const projRows = await db.sql<ProjectRow>`SELECT * FROM projects WHERE id = ${att.project_id}::uuid LIMIT 1`;
  const proj = projRows[0];
  if (!proj || !(await canAccessProject(auth.user, proj))) {
    throw new HttpError(403, "이 첨부파일을 다운로드할 권한이 없습니다.", "FORBIDDEN");
  }

  const store = getAttachmentsStore(context);
  const data = await store.get(att.storage_key, { type: "arrayBuffer", consistency: "strong" });
  if (data === null) {
    throw new HttpError(404, "저장소에서 파일을 찾을 수 없습니다.", "FILE_MISSING");
  }

  return new Response(data, {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(att.original_filename)}`,
      "Content-Security-Policy": "default-src 'none'",
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin"
    }
  });
}

export async function handleDeleteAttachment(
  req: Request,
  auth: AuthContext,
  context: Context,
  attachmentId: string
): Promise<Response> {
  if (!isUuid(attachmentId)) throw new HttpError(404, "첨부파일을 찾을 수 없습니다.", "NOT_FOUND");

  const attRows = await db.sql<AttachmentRow>`
    SELECT * FROM attachments WHERE id = ${attachmentId}::uuid AND is_deleted = FALSE LIMIT 1
  `;
  const att = attRows[0];
  if (!att) throw new HttpError(404, "첨부파일을 찾을 수 없습니다.", "NOT_FOUND");

  if (auth.user.role !== "super_admin") {
    const projRows = await db.sql<ProjectRow>`
      SELECT * FROM projects WHERE id = ${att.project_id}::uuid LIMIT 1
    `;
    const proj = projRows[0];
    if (!proj || !(await canEditProject(auth.user, proj)) || att.uploader_id !== auth.user.id) {
      throw new HttpError(403, "첨부파일을 삭제할 권한이 없습니다.", "FORBIDDEN");
    }
  }

  await db.sql`UPDATE attachments SET is_deleted = TRUE WHERE id = ${att.id}::uuid`;
  await addAudit({
    actorId: auth.user.id,
    action: "attachment.delete",
    targetType: "attachment",
    targetId: att.id,
    projectId: att.project_id,
    summary: `첨부파일 삭제 (${att.original_filename})`,
    ip: getClientIp(req, context)
  });

  return jsonResponse(200, { ok: true });
}
