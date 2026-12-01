package com.nexus.dto;

import java.time.Instant;

public record RebuildResponse(int documentsIndexed,
                              int documentsFailed,
                              int vocabularySize,
                              long totalPostings,
                              long durationMs,
                              Instant completedAt) {
}
