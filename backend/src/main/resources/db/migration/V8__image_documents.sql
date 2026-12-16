-- Images (photos, screenshots, scans) can be uploaded; their text is read with OCR.
ALTER TABLE documents DROP CONSTRAINT IF EXISTS chk_documents_file_type;
ALTER TABLE documents ADD CONSTRAINT chk_documents_file_type
    CHECK (file_type IN ('TXT', 'PDF', 'DOCX', 'PNG', 'JPG', 'JPEG', 'WEBP'));
