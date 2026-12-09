-- Counts OCR starts without progress, so a PDF that repeatedly crashes the server is not retried forever.
ALTER TABLE pdf_processing ADD COLUMN ocr_attempts INTEGER NOT NULL DEFAULT 0;
