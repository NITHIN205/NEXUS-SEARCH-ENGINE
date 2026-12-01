package com.nexus.dto;

import com.nexus.entity.Document;

import java.time.Instant;

public record DocumentSummaryDto(long id,
                                 String title,
                                 String originalFilename,
                                 String fileType,
                                 String contentType,
                                 long fileSize,
                                 String status,
                                 String errorMessage,
                                 int tokenCount,
                                 int uniqueTerms,
                                 Instant uploadedAt,
                                 Instant indexedAt) {

    public static DocumentSummaryDto from(Document d) {
        return new DocumentSummaryDto(d.getId(), d.getTitle(), d.getOriginalFilename(), d.getFileType().name(),
                d.getContentType(), d.getFileSize(), d.getStatus().name(), d.getErrorMessage(),
                d.getTokenCount(), d.getUniqueTerms(), d.getUploadedAt(), d.getIndexedAt());
    }
}
