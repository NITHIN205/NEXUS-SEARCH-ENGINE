package com.nexus.entity;

import com.nexus.search.RankingAlgorithm;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;

/** Running per-algorithm aggregates, updated atomically on each search. */
@Entity
@Table(name = "search_statistics")
public class SearchStatistic {

    @Id
    @Enumerated(EnumType.STRING)
    @Column(length = 10)
    private RankingAlgorithm algorithm;

    @Column(name = "total_searches", nullable = false)
    private long totalSearches;

    @Column(name = "total_results", nullable = false)
    private long totalResults;

    @Column(name = "total_execution_time_ms", nullable = false)
    private double totalExecutionTimeMs;

    @Column(name = "last_searched_at")
    private Instant lastSearchedAt;

    protected SearchStatistic() {
    }

    public RankingAlgorithm getAlgorithm() {
        return algorithm;
    }

    public long getTotalSearches() {
        return totalSearches;
    }

    public long getTotalResults() {
        return totalResults;
    }

    public double getTotalExecutionTimeMs() {
        return totalExecutionTimeMs;
    }

    public Instant getLastSearchedAt() {
        return lastSearchedAt;
    }
}
