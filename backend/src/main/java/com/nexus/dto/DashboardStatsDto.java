package com.nexus.dto;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;

public record DashboardStatsDto(long totalDocuments,
                                long indexedDocuments,
                                long failedDocuments,
                                long pendingDocuments,
                                int vocabularySize,
                                long totalPostings,
                                long totalTokens,
                                double averageDocumentLength,
                                long storageBytes,
                                long totalSearches,
                                double averageExecutionTimeMs,
                                String indexStatus,
                                Instant lastIndexedAt,
                                Instant lastRebuildAt,
                                List<AlgorithmUsage> algorithmUsage,
                                List<RecentSearch> recentSearches,
                                List<DailyCount> searchesPerDay,
                                List<TermStat> topTerms) {

    public record AlgorithmUsage(String algorithm, long searches, double averageExecutionTimeMs, double averageResults) {
    }

    public record RecentSearch(long id, String query, String algorithm, int resultCount, double executionTimeMs,
                               Instant searchedAt) {
    }

    public record DailyCount(LocalDate date, long count) {
    }

    public record TermStat(String term, int documentFrequency, long totalFrequency) {
    }
}
