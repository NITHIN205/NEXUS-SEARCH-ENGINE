package com.nexus.service;

import com.nexus.dto.DashboardStatsDto;
import com.nexus.entity.DocumentStatus;
import com.nexus.entity.SearchStatistic;
import com.nexus.indexing.IndexService;
import com.nexus.indexing.InvertedIndex;
import com.nexus.repository.DocumentRepository;
import com.nexus.repository.SearchHistoryRepository;
import com.nexus.repository.SearchStatisticRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Date;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** Aggregates real statistics from the database and the live inverted index. */
@Service
public class DashboardService {

    private static final int DAYS = 14;

    private final DocumentRepository documentRepository;
    @org.springframework.beans.factory.annotation.Autowired
    private com.nexus.vault.DocumentScopes scopes;
    private final SearchHistoryRepository historyRepository;
    private final SearchStatisticRepository statisticRepository;
    private final IndexService indexService;

    public DashboardService(DocumentRepository documentRepository, SearchHistoryRepository historyRepository,
                            SearchStatisticRepository statisticRepository, IndexService indexService) {
        this.documentRepository = documentRepository;
        this.historyRepository = historyRepository;
        this.statisticRepository = statisticRepository;
        this.indexService = indexService;
    }

    @Transactional(readOnly = true)
    public DashboardStatsDto stats() {
        InvertedIndex index = indexService.index();

        List<DashboardStatsDto.AlgorithmUsage> usage = new ArrayList<>();
        long totalSearches = 0;
        double totalMs = 0;
        List<SearchStatistic> statistics = new ArrayList<>(statisticRepository.findAll());
        statistics.sort(Comparator.comparing(s -> s.getAlgorithm().ordinal()));
        for (SearchStatistic s : statistics) {
            long n = s.getTotalSearches();
            totalSearches += n;
            totalMs += s.getTotalExecutionTimeMs();
            usage.add(new DashboardStatsDto.AlgorithmUsage(s.getAlgorithm().label(), n,
                    n == 0 ? 0 : s.getTotalExecutionTimeMs() / n,
                    n == 0 ? 0 : (double) s.getTotalResults() / n));
        }

        List<DashboardStatsDto.RecentSearch> recent = historyRepository.findTop12ByOrderBySearchedAtDesc().stream()
                .map(h -> new DashboardStatsDto.RecentSearch(h.getId(), h.getQuery(), h.getAlgorithm().label(),
                        h.getResultCount(), h.getExecutionTimeMs(), h.getSearchedAt()))
                .toList();

        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        LocalDate first = today.minusDays(DAYS - 1);
        Map<LocalDate, Long> perDay = new HashMap<>();
        for (Object[] row : historyRepository.countPerDaySince(first.atStartOfDay().toInstant(ZoneOffset.UTC))) {
            perDay.put(toLocalDate(row[0]), ((Number) row[1]).longValue());
        }
        List<DashboardStatsDto.DailyCount> daily = new ArrayList<>();
        for (LocalDate d = first; !d.isAfter(today); d = d.plusDays(1)) {
            daily.add(new DashboardStatsDto.DailyCount(d, perDay.getOrDefault(d, 0L)));
        }

        List<DashboardStatsDto.TermStat> topTerms = index.topTerms(12, scopes.allowedNow()).stream()
                .map(t -> new DashboardStatsDto.TermStat(t.term(), t.documentFrequency(), t.totalFrequency()))
                .toList();

        return new DashboardStatsDto(
                documentRepository.count(),
                documentRepository.countByStatus(DocumentStatus.INDEXED),
                documentRepository.countByStatus(DocumentStatus.FAILED),
                documentRepository.countByStatus(DocumentStatus.PENDING) + documentRepository.countByStatus(DocumentStatus.INDEXING),
                index.vocabularySize(),
                index.totalPostings(),
                index.totalTokens(),
                Math.round(index.averageDocumentLength() * 10.0) / 10.0,
                documentRepository.totalStorageBytes(),
                totalSearches,
                totalSearches == 0 ? 0 : totalMs / totalSearches,
                indexService.status().name(),
                documentRepository.findLastIndexedAt(),
                indexService.lastRebuildAt(),
                usage,
                recent,
                daily,
                topTerms);
    }

    private static LocalDate toLocalDate(Object value) {
        if (value instanceof LocalDate d) return d;
        if (value instanceof Date d) return d.toLocalDate();
        if (value instanceof java.util.Date d) return d.toInstant().atZone(ZoneOffset.UTC).toLocalDate();
        if (value instanceof Instant i) return i.atZone(ZoneOffset.UTC).toLocalDate();
        return LocalDate.parse(value.toString().substring(0, 10));
    }
}
