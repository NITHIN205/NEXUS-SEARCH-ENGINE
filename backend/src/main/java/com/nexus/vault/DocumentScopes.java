package com.nexus.vault;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.function.LongPredicate;

/** Which document ids belong to the caller's current library, for filtering the shared in-memory index. */
@Component
public class DocumentScopes {

    private final JdbcTemplate jdbc;

    public DocumentScopes(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Predicate for ranking: only documents of the caller's own library pass. */
    public LongPredicate allowed(Scope scope) {
        if (!scope.isPrivateWorkspace()) {
            return id -> false; // signed out: no documents are visible
        }
        List<Long> ids = jdbc.queryForList("SELECT id FROM documents WHERE workspace_id = ?", Long.class, scope.workspaceId());
        Set<Long> set = new HashSet<>(ids);
        return set::contains;
    }

    public LongPredicate allowedNow() {
        return allowed(Scope.current());
    }
}
