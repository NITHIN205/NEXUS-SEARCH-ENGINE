package com.nexus.dto;

import java.util.List;

public record UploadResponse(int uploaded, int failed, List<FileResult> results) {

    /**
     * Outcome for one file. {@code document} is present when the file was stored (even if indexing failed).
     * {@code note} is an informational message, e.g. a duplicate that was skipped or OCR in progress.
     */
    public record FileResult(String fileName, boolean success, DocumentSummaryDto document, String error, String note) {
    }
}
