-- Bulk PDF content search: durable originals, page-level text with full-text search, OCR progress.

-- Original file bytes, so PDFs can be opened at a page even when the server's local disk is reset.
CREATE TABLE document_files (
    document_id BIGINT PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
    data        BYTEA  NOT NULL
);

-- Text of every PDF page (from the text layer, or OCR for scanned pages), searchable with Postgres FTS.
CREATE TABLE document_pages (
    id            BIGSERIAL PRIMARY KEY,
    document_id   BIGINT  NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
    page_number   INTEGER NOT NULL,
    content       TEXT    NOT NULL,
    ocr           BOOLEAN NOT NULL DEFAULT FALSE,
    search_vector TSVECTOR GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
    CONSTRAINT uq_document_pages_page UNIQUE (document_id, page_number),
    CONSTRAINT chk_document_pages_number CHECK (page_number >= 1)
);

CREATE INDEX idx_document_pages_search ON document_pages USING GIN (search_vector);

-- Page-extraction state per PDF, so work is never repeated and OCR resumes after a restart.
CREATE TABLE pdf_processing (
    document_id   BIGINT PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
    status        VARCHAR(20)  NOT NULL,
    page_count    INTEGER      NOT NULL DEFAULT 0,
    ocr_pending   INTEGER      NOT NULL DEFAULT 0,
    ocr_done      INTEGER      NOT NULL DEFAULT 0,
    error_message VARCHAR(2000),
    updated_at    TIMESTAMPTZ  NOT NULL DEFAULT now(),
    CONSTRAINT chk_pdf_processing_status CHECK (status IN ('DONE', 'OCR_PENDING', 'NO_ORIGINAL', 'FAILED'))
);

CREATE INDEX idx_pdf_processing_status ON pdf_processing (status);
