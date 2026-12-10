-- Private Knowledge Vault: optional accounts, private workspaces, members, audit log.
-- Documents with workspace_id NULL form the public library (unchanged behaviour).

CREATE TABLE vault_users (
    id            BIGSERIAL PRIMARY KEY,
    email         VARCHAR(320) NOT NULL UNIQUE,
    name          VARCHAR(120) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE vault_sessions (
    token_hash CHAR(64)    PRIMARY KEY,
    user_id    BIGINT      NOT NULL REFERENCES vault_users (id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_vault_sessions_user ON vault_sessions (user_id);

CREATE TABLE vault_workspaces (
    id         BIGSERIAL PRIMARY KEY,
    name       VARCHAR(120) NOT NULL,
    owner_id   BIGINT       NOT NULL REFERENCES vault_users (id),
    created_at TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE vault_members (
    workspace_id BIGINT      NOT NULL REFERENCES vault_workspaces (id) ON DELETE CASCADE,
    user_id      BIGINT      NOT NULL REFERENCES vault_users (id) ON DELETE CASCADE,
    role         VARCHAR(10) NOT NULL CHECK (role IN ('OWNER', 'EDITOR', 'VIEWER')),
    added_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX idx_vault_members_user ON vault_members (user_id);

CREATE TABLE vault_audit (
    id           BIGSERIAL PRIMARY KEY,
    at           TIMESTAMPTZ  NOT NULL DEFAULT now(),
    user_id      BIGINT,
    user_email   VARCHAR(320),
    workspace_id BIGINT,
    action       VARCHAR(40)  NOT NULL,
    document_id  BIGINT,
    detail       VARCHAR(500),
    ip           VARCHAR(64)
);
CREATE INDEX idx_vault_audit_ws ON vault_audit (workspace_id, at DESC);
CREATE INDEX idx_vault_audit_user ON vault_audit (user_id, at DESC);

-- Master key for encrypting private files when VAULT_MASTER_KEY is not set in the environment.
CREATE TABLE vault_keys (
    id   SMALLINT PRIMARY KEY CHECK (id = 1),
    k    BYTEA    NOT NULL
);

-- No ON DELETE action: a workspace's documents are removed by the application first, so private
-- documents can never silently become public.
ALTER TABLE documents ADD COLUMN workspace_id BIGINT REFERENCES vault_workspaces (id);
ALTER TABLE documents ADD COLUMN encrypted BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX idx_documents_workspace ON documents (workspace_id);
