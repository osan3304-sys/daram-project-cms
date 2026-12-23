export class HttpError extends Error {
  public readonly statusCode: number;
  public readonly code: string;

  constructor(statusCode: number, message: string, code: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface UserRow {
  id: string;
  username: string;
  display_name: string;
  role: "super_admin" | "manager";
  password_hash: string;
  is_active: boolean;
  must_change_password: boolean;
  last_login_at: string | Date | null;
  created_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface SessionRow {
  id: string;
  user_id: string;
  csrf_token: string;
  expires_at: string | Date;
  revoked_at: string | Date | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string | Date;
}

export interface AuthContext {
  user: UserRow;
  session: SessionRow;
}

export interface ProjectRow {
  id: string;
  name: string;
  client_name: string;
  website_url: string | null;
  assignee_id: string | null;
  status: "planned" | "in_progress" | "maintenance" | "completed";
  legacy_status: string | null;
  start_date: string | Date | null;
  due_date: string | Date | null;
  summary: string | null;
  is_archived: boolean;
  archived_at: string | Date | null;
  created_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface ProjectAccessRow {
  id: string;
  project_id: string;
  user_id: string;
  can_edit: boolean;
  can_view_credentials: boolean;
  granted_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface HostingInfoRow {
  id: string;
  project_id: string;
  domain_name: string | null;
  domain_registrar: string | null;
  domain_expires_at: string | Date | null;
  hosting_provider: string | null;
  server_host: string | null;
  hosting_expires_at: string | Date | null;
  hosting_admin_url: string | null;
  hosting_admin_id: string | null;
  hosting_admin_pw_ciphertext: string | null;
  hosting_admin_pw_iv: string | null;
  hosting_admin_pw_tag: string | null;
  hosting_admin_pw_alg: string | null;
  hosting_admin_pw_key_version: string | null;
  github_repo_url: string | null;
  deploy_provider: string | null;
  deploy_admin_url: string | null;
  server_notes: string | null;
  updated_at: string | Date;
}

export interface CredentialRow {
  id: string;
  project_id: string;
  cred_type: "ftp_sftp" | "db" | "web_admin";
  label: string;
  protocol: string | null;
  host_or_url: string | null;
  port: number | null;
  db_type: string | null;
  db_name: string | null;
  username: string | null;
  secret_ciphertext: string | null;
  secret_iv: string | null;
  secret_tag: string | null;
  secret_alg: string | null;
  secret_key_version: string | null;
  secret_ref: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface CommentRow {
  id: string;
  project_id: string;
  author_id: string;
  body: string;
  is_edited: boolean;
  edited_at: string | Date | null;
  is_deleted: boolean;
  deleted_at: string | Date | null;
  deleted_by: string | null;
  created_at: string | Date;
  updated_at: string | Date;
}

export interface AttachmentRow {
  id: string;
  project_id: string;
  comment_id: string | null;
  uploader_id: string;
  original_filename: string;
  storage_key: string;
  mime_type: string;
  size_bytes: number | string;
  is_deleted: boolean;
  created_at: string | Date;
}

export interface AuditLogRow {
  id: string;
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id: string | null;
  project_id: string | null;
  summary: string;
  ip_address: string | null;
  created_at: string | Date;
}

export interface EncryptedSecret {
  ciphertext: string;
  iv: string;
  tag: string;
  alg: string;
  keyVersion: string;
}

export interface ExpirySummary {
  hasExpiry: boolean;
  hasOverdue: boolean;
  soonestUpcomingDays: number | null;
  nearestDate: string;
  nearestDaysLeft: number;
  nearestKind: string;
  nearestKindLabel: string;
}
