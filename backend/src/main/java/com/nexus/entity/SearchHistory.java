package com.nexus.entity;

import com.nexus.search.RankingAlgorithm;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;

@Entity
@Table(name = "search_history")
public class SearchHistory {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 500)
    private String query;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10)
    private RankingAlgorithm algorithm;

    @Column(name = "result_count", nullable = false)
    private int resultCount;

    @Column(name = "execution_time_ms", nullable = false)
    private double executionTimeMs;

    @Column(name = "searched_at", nullable = false)
    private Instant searchedAt;

    protected SearchHistory() {
    }

    public SearchHistory(String query, RankingAlgorithm algorithm, int resultCount, double executionTimeMs) {
        this.query = query.length() > 500 ? query.substring(0, 500) : query;
        this.algorithm = algorithm;
        this.resultCount = resultCount;
        this.executionTimeMs = executionTimeMs;
        this.searchedAt = Instant.now();
    }

    public Long getId() {
        return id;
    }

    public String getQuery() {
        return query;
    }

    public RankingAlgorithm getAlgorithm() {
        return algorithm;
    }

    public int getResultCount() {
        return resultCount;
    }

    public double getExecutionTimeMs() {
        return executionTimeMs;
    }

    public Instant getSearchedAt() {
        return searchedAt;
    }
}
