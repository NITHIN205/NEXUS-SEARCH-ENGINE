package com.nexus.service;

import com.nexus.dto.SearchHistoryEntryDto;
import com.nexus.entity.SearchHistory;
import com.nexus.repository.SearchHistoryRepository;
import com.nexus.repository.SearchStatisticRepository;
import com.nexus.search.RankingAlgorithm;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/** Records every executed search in the history table and the per-algorithm aggregates. */
@Service
public class SearchAnalyticsService {

    private final SearchHistoryRepository historyRepository;
    private final SearchStatisticRepository statisticRepository;

    public SearchAnalyticsService(SearchHistoryRepository historyRepository,
                                  SearchStatisticRepository statisticRepository) {
        this.historyRepository = historyRepository;
        this.statisticRepository = statisticRepository;
    }

    /** Most recent searches, newest first. {@code limit} is clamped to 1..200. */
    @Transactional(readOnly = true)
    public List<SearchHistoryEntryDto> history(int limit) {
        int size = Math.max(1, Math.min(200, limit));
        return historyRepository.findAllByOrderBySearchedAtDesc(PageRequest.of(0, size)).stream()
                .map(h -> new SearchHistoryEntryDto(h.getId(), h.getQuery(), h.getAlgorithm().label(),
                        h.getResultCount(), h.getExecutionTimeMs(), h.getSearchedAt()))
                .toList();
    }

    @Transactional
    public void record(String query, RankingAlgorithm algorithm, int resultCount, double executionTimeMs) {
        historyRepository.save(new SearchHistory(query, algorithm, resultCount, executionTimeMs));
        statisticRepository.recordSearch(algorithm.name(), resultCount, executionTimeMs);
    }
}
