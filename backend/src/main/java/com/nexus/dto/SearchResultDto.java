package com.nexus.dto;

import java.time.Instant;
import java.util.List;
import java.util.Map;

public record SearchResultDto(int rank,
                              long documentId,
                              String title,
                              String snippet,
                              List<HighlightDto> highlights,
                              double score,
                              List<String> matchingTerms,
                              String fileType,
                              long fileSize,
                              Instant uploadedAt,
                              int tokenCount,
                              Map<String, String> metadata) {

    /** Character range [start, end) of a matching word inside {@code snippet}. */
    public record HighlightDto(int start, int end) {
    }
}
