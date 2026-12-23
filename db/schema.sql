-- DARAM Project CMS 1.0 — PostgreSQL Schema Reference
-- Note: Hosted Netlify Database migrations live in netlify/database/migrations/

-- PostgreSQL 13+ (including Netlify Database / local PGlite 16.3) provides gen_random_uuid() natively without pgcrypto.

-- 1. users: Admin-created internal accounts (no public signup)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username VARCHAR(64) NOT NULL UNIQUE,
  display_name VARCHAR(100) NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('super_admin', 'manager')),
  password_hash TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. projects: Core project records
CREATE TABLE IF NOT EXISTS projects (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(200) NOT NULL,
  client_name VARCHAR(200) NOT NULL,
  website_url TEXT,
  assignee_id UUID REFERENCES users(id) ON DELETE SET NULL,
  status VARCHAR(24) NOT NULL CHECK (status IN ('planned', 'in_progress', 'maintenance', 'completed')),
  legacy_status VARCHAR(64), -- Reserved for future legacy data migration without losing original status
  start_date DATE,
  due_date DATE,
  summary TEXT,
  is_archived BOOLEAN NOT NULL DEFAULT FALSE,
  archived_at TIMESTAMPTZ,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_projects_status_archived ON projects (is_archived, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_projects_assignee ON projects (assignee_id);

-- 3. project_access: Per-project authorization and credential reveal permission
CREATE TABLE IF NOT EXISTS project_access (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  can_edit BOOLEAN NOT NULL DEFAULT TRUE,
  can_view_credentials BOOLEAN NOT NULL DEFAULT FALSE,
  granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_access_user ON project_access (user_id);

-- 4. hosting_info: Optional domain, hosting, and dev/deploy links (1:1 with projects)
CREATE TABLE IF NOT EXISTS hosting_info (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  domain_name VARCHAR(255),
  domain_registrar VARCHAR(120),
  domain_expires_at DATE,
  hosting_provider VARCHAR(120),
  server_host VARCHAR(255),
  hosting_expires_at DATE,
  hosting_admin_url TEXT,
  hosting_admin_id VARCHAR(160),
  hosting_admin_pw_ciphertext TEXT,
  hosting_admin_pw_iv TEXT,
  hosting_admin_pw_tag TEXT,
  hosting_admin_pw_alg VARCHAR(48),
  hosting_admin_pw_key_version VARCHAR(32),
  github_repo_url TEXT,
  deploy_provider VARCHAR(120),
  deploy_admin_url TEXT,
  server_notes TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hosting_domain_expiry ON hosting_info (domain_expires_at) WHERE domain_expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hosting_server_expiry ON hosting_info (hosting_expires_at) WHERE hosting_expires_at IS NOT NULL;

-- 5. credentials: Optional server/DB/web-admin credentials (authenticated encryption at rest)
CREATE TABLE IF NOT EXISTS credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  cred_type VARCHAR(24) NOT NULL CHECK (cred_type IN ('ftp_sftp', 'db', 'web_admin')),
  label VARCHAR(120) NOT NULL,
  protocol VARCHAR(32),          -- e.g. sftp, ftps, ftp
  host_or_url TEXT,
  port INTEGER CHECK (port IS NULL OR (port >= 1 AND port <= 65535)),
  db_type VARCHAR(64),           -- e.g. PostgreSQL, MySQL, MariaDB
  db_name VARCHAR(128),
  username VARCHAR(160),
  secret_ciphertext TEXT,        -- Encrypted secret (never indexed, never returned in list/detail)
  secret_iv TEXT,                -- Unique random nonce/IV per encryption
  secret_tag TEXT,               -- Authentication tag (GCM or Encrypt-then-MAC)
  secret_alg VARCHAR(48),        -- e.g. AES-256-GCM or AES-256-CBC-HMAC-SHA256
  secret_key_version VARCHAR(32),
  secret_ref VARCHAR(255),       -- Optional external secret manager reference
  notes TEXT,                    -- Non-secret operational notes only
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_credentials_project ON credentials (project_id);

-- 6. comments: Project work log comments
CREATE TABLE IF NOT EXISTS comments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  body TEXT NOT NULL,
  is_edited BOOLEAN NOT NULL DEFAULT FALSE,
  edited_at TIMESTAMPTZ,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  deleted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_comments_project_created ON comments (project_id, created_at DESC);

-- 7. attachments: Metadata for private project/comment files
CREATE TABLE IF NOT EXISTS attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  comment_id UUID REFERENCES comments(id) ON DELETE SET NULL,
  uploader_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  original_filename VARCHAR(255) NOT NULL,
  storage_key VARCHAR(255) NOT NULL UNIQUE,
  mime_type VARCHAR(128) NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_attachments_project ON attachments (project_id);
CREATE INDEX IF NOT EXISTS idx_attachments_comment ON attachments (comment_id);

-- 8. audit_log: Security & activity trail (NEVER store plaintext passwords/secrets)
CREATE TABLE IF NOT EXISTS audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
  action VARCHAR(64) NOT NULL,
  target_type VARCHAR(32) NOT NULL,
  target_id UUID,
  project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_project ON audit_log (project_id, created_at DESC);

-- 9. sessions: Server-side session table for immediate revocation & CSRF binding
CREATE TABLE IF NOT EXISTS sessions (
  id VARCHAR(128) PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token VARCHAR(128) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  ip_address VARCHAR(64),
  user_agent VARCHAR(255),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_active ON sessions (user_id) WHERE revoked_at IS NULL;

-- 10. login_attempts: Rate limiting table for brute-force protection
CREATE TABLE IF NOT EXISTS login_attempts (
  id BIGSERIAL PRIMARY KEY,
  username VARCHAR(64) NOT NULL,
  ip_address VARCHAR(64) NOT NULL,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  succeeded BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX IF NOT EXISTS idx_login_attempts_lookup ON login_attempts (username, ip_address, attempted_at DESC);
