package com.nexus.dto;

import java.time.Instant;

/**
 * @param status   UP when database and index are usable, DEGRADED when the index is not ready, DOWN when
 *                 the database is unreachable
 */
public record HealthResponse(String status,
                             String database,
                             String index,
                             int indexedDocuments,
                             int vocabularySize,
                             String version,
                             Instant timestamp) {
}
