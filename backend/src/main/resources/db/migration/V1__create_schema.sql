-- NEXUS schema: documents, extracted content, metadata, inverted index postings, search analytics.

CREATE TABLE documents (
    id                BIGSERIAL PRIMARY KEY,
    title             VARCHAR(512)  NOT NULL,
    original_filename VARCHAR(512)  NOT NULL,
    file_type         VARCHAR(10)   NOT NULL,
    content_type      VARCHAR(255),
    file_size         BIGINT        NOT NULL,
    storage_path      VARCHAR(1024) NOT NULL,
    checksum          VARCHAR(64)   NOT NULL,
    status            VARCHAR(20)   NOT NULL DEFAULT 'PENDING',
    error_message     VARCHAR(2000),
    token_count       INTEGER       NOT NULL DEFAULT 0,
    unique_terms      INTEGER       NOT NULL DEFAULT 0,
    uploaded_at       TIMESTAMPTZ   NOT NULL DEFAULT now(),
    indexed_at        TIMESTAMPTZ,
    CONSTRAINT chk_documents_file_type CHECK (file_type IN ('TXT', 'PDF', 'DOCX')),
    CONSTRAINT chk_documents_status CHECK (status IN ('PENDING', 'INDEXING', 'INDEXED', 'FAILED')),
    CONSTRAINT chk_documents_file_size CHECK (file_size >= 0),
    CONSTRAINT chk_documents_counts CHECK (token_count >= 0 AND unique_terms >= 0)
);

CREATE INDEX idx_documents_status ON documents (status);
CREATE INDEX idx_documents_uploaded_at ON documents (uploaded_at DESC);
CREATE INDEX idx_documents_checksum ON documents (checksum);

-- Extracted plain text, kept apart from the documents row so listings stay light.
CREATE TABLE document_contents (
    document_id BIGINT PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
    content     TEXT   NOT NULL
);

CREATE TABLE document_metadata (
    id          BIGSERIAL PRIMARY KEY,
    document_id BIGINT       NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    meta_key    VARCHAR(128) NOT NULL,
    meta_value  VARCHAR(2000) NOT NULL,
    CONSTRAINT uq_document_metadata_key UNIQUE (document_id, meta_key)
);

-- Persistent inverted index: one row per (term, document) posting.
CREATE TABLE index_entries (
    id             BIGSERIAL PRIMARY KEY,
    term           VARCHAR(64) NOT NULL,
    document_id    BIGINT      NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    term_frequency INTEGER     NOT NULL,
    positions      TEXT        NOT NULL,
    CONSTRAINT uq_index_entries_term_document UNIQUE (term, document_id),
    CONSTRAINT chk_index_entries_tf CHECK (term_frequency > 0)
);

-- uq_index_entries_term_document already serves lookups by term; this one serves deletes/loads by document.
CREATE INDEX idx_index_entries_document ON index_entries (document_id);

CREATE TABLE search_history (
    id                BIGSERIAL PRIMARY KEY,
    query             VARCHAR(500)     NOT NULL,
    algorithm         VARCHAR(10)      NOT NULL,
    result_count      INTEGER          NOT NULL,
    execution_time_ms DOUBLE PRECISION NOT NULL,
    searched_at       TIMESTAMPTZ      NOT NULL DEFAULT now(),
    CONSTRAINT chk_search_history_algorithm CHECK (algorithm IN ('BM25', 'TF_IDF'))
);

CREATE INDEX idx_search_history_searched_at ON search_history (searched_at DESC);

-- Running aggregates per ranking algorithm (updated with an UPSERT on every search).
CREATE TABLE search_statistics (
    algorithm               VARCHAR(10) PRIMARY KEY,
    total_searches          BIGINT           NOT NULL DEFAULT 0,
    total_results           BIGINT           NOT NULL DEFAULT 0,
    total_execution_time_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
    last_searched_at        TIMESTAMPTZ,
    CONSTRAINT chk_search_statistics_algorithm CHECK (algorithm IN ('BM25', 'TF_IDF'))
);

INSERT INTO search_statistics (algorithm) VALUES ('BM25'), ('TF_IDF');
