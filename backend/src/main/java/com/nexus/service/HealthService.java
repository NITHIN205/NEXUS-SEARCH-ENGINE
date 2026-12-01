package com.nexus.service;

import com.nexus.dto.HealthResponse;
import com.nexus.indexing.IndexService;
import com.nexus.indexing.IndexStatus;
import org.springframework.stereotype.Service;

import javax.sql.DataSource;
import java.sql.Connection;
import java.time.Instant;

/** Real liveness checks: a database round-trip and the state of the inverted index. */
@Service
public class HealthService {

    private static final String VERSION = "1.0.0";

    private final DataSource dataSource;
    private final IndexService indexService;

    public HealthService(DataSource dataSource, IndexService indexService) {
        this.dataSource = dataSource;
        this.indexService = indexService;
    }

    public HealthResponse check() {
        boolean databaseUp;
        try (Connection connection = dataSource.getConnection()) {
            databaseUp = connection.isValid(2);
        } catch (Exception e) {
            databaseUp = false;
        }
        IndexStatus indexStatus = indexService.status();
        String status;
        if (!databaseUp) {
            status = "DOWN";
        } else if (indexStatus == IndexStatus.READY || indexStatus == IndexStatus.REBUILDING) {
            status = "UP";
        } else {
            status = "DEGRADED";
        }
        return new HealthResponse(status, databaseUp ? "UP" : "DOWN", indexStatus.name(),
                indexService.index().documentCount(), indexService.index().vocabularySize(), VERSION, Instant.now());
    }
}
