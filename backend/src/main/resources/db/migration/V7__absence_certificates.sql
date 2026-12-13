-- Certificates of absence: signed proof that a phrase (and its listed variants) appears in none of a fixed
-- set of documents. See com.nexus.absence.AbsenceCertificates.

-- The server's Ed25519 signing key (one row). Certificates signed with it verify for as long as it is kept.
CREATE TABLE absence_signing_keys (
    id          INTEGER      PRIMARY KEY,
    algorithm   VARCHAR(20)  NOT NULL,
    key_id      VARCHAR(16)  NOT NULL,
    public_key  TEXT         NOT NULL,
    private_key TEXT         NOT NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT chk_absence_single_key CHECK (id = 1)
);

-- Every certificate issued, so it can be looked up and verified again by its id.
CREATE TABLE absence_certificates (
    id             VARCHAR(36)  PRIMARY KEY,
    workspace_id   BIGINT       REFERENCES vault_workspaces (id) ON DELETE CASCADE,
    phrase         VARCHAR(200) NOT NULL,
    document_count INTEGER      NOT NULL,
    variant_count  INTEGER      NOT NULL,
    merkle_root    VARCHAR(64)  NOT NULL,
    key_id         VARCHAR(16)  NOT NULL,
    certificate    TEXT         NOT NULL,
    issued_at      TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX idx_absence_certificates_scope ON absence_certificates ((COALESCE(workspace_id, 0)), issued_at DESC);
