package com.nexus.repository;

import com.nexus.entity.SearchHistory;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.Instant;
import java.util.List;

public interface SearchHistoryRepository extends JpaRepository<SearchHistory, Long> {

    List<SearchHistory> findTop12ByOrderBySearchedAtDesc();

    List<SearchHistory> findAllByOrderBySearchedAtDesc(Pageable pageable);

    /** Rows of [day (date, UTC), count]. */
    @Query(value = """
            SELECT CAST(searched_at AT TIME ZONE 'UTC' AS date) AS day, COUNT(*) AS total
            FROM search_history
            WHERE searched_at >= :since
            GROUP BY 1
            ORDER BY 1
            """, nativeQuery = true)
    List<Object[]> countPerDaySince(@Param("since") Instant since);
}
