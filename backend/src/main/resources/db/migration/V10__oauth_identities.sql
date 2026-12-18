-- Sign in with Google, Microsoft or GitHub: each outside account is linked to one NEXUS account.
-- Accounts created this way have no password (password_hash holds a marker that never verifies).
CREATE TABLE vault_identities (
    provider   VARCHAR(20)  NOT NULL,
    subject    VARCHAR(255) NOT NULL,
    user_id    BIGINT       NOT NULL REFERENCES vault_users (id) ON DELETE CASCADE,
    email      VARCHAR(320),
    created_at TIMESTAMPTZ  NOT NULL DEFAULT now(),
    PRIMARY KEY (provider, subject)
);
CREATE INDEX idx_vault_identities_user ON vault_identities (user_id);
