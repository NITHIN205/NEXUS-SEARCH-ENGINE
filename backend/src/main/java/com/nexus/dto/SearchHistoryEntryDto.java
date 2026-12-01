package com.nexus.dto;

import java.time.Instant;

/** One executed search, as stored in the search_history table. */
public record SearchHistoryEntryDto(long id,
                                    String query,
                                    String algorithm,
                                    int resultCount,
                                    double executionTimeMs,
                                    Instant searchedAt) {
}
