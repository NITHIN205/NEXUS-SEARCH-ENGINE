package com.nexus.repository;

import com.nexus.entity.SearchStatistic;
import com.nexus.search.RankingAlgorithm;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface SearchStatisticRepository extends JpaRepository<SearchStatistic, RankingAlgorithm> {

    /** Atomic in-database increment, safe under concurrent searches. */
    @Modifying
    @Query(value = """
            INSERT INTO search_statistics (algorithm, total_searches, total_results, total_execution_time_ms, last_searched_at)
            VALUES (:algorithm, 1, :results, :ms, now())
            ON CONFLICT (algorithm) DO UPDATE SET
                total_searches = search_statistics.total_searches + 1,
                total_results = search_statistics.total_results + EXCLUDED.total_results,
                total_execution_time_ms = search_statistics.total_execution_time_ms + EXCLUDED.total_execution_time_ms,
                last_searched_at = EXCLUDED.last_searched_at
            """, nativeQuery = true)
    int recordSearch(@Param("algorithm") String algorithm, @Param("results") long results, @Param("ms") double ms);
}
