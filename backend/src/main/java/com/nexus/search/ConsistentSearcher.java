package com.nexus.search;

import com.nexus.indexing.InvertedIndex;

import java.util.Collection;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.function.Function;

/**
 * Guarantees that search results only contain documents that still exist and are INDEXED in the
 * database (the system of record).
 *
 * <p>The in-memory index is normally kept in step with the database, but rows can disappear outside
 * the application (manual SQL, a restored backup, a failed transaction elsewhere). Any ranked
 * document the database does not confirm is evicted from the in-memory index and the query is
 * re-evaluated, so both the result list <em>and</em> {@code totalMatches} reflect live documents only.
 */
public class ConsistentSearcher {

    private static final int MAX_PASSES = 3;

    private final SearchEngine engine;
    private final InvertedIndex index;

    public ConsistentSearcher(SearchEngine engine, InvertedIndex index) {
        this.engine = engine;
        this.index = index;
    }

    /**
     * @param outcome  final outcome, containing only confirmed documents
     * @param evicted  stale document ids that were removed from the in-memory index
     */
    public record Result(SearchOutcome outcome, Set<Long> evicted) {
    }

    /**
     * @param liveDocuments given candidate ids, returns the subset that exists and is searchable
     */
    public Result search(String query, RankingAlgorithm algorithm, int limit,
                         Function<Collection<Long>, Set<Long>> liveDocuments) {
        return search(query, algorithm, limit, null, liveDocuments);
    }

    /**
     * @param allowed documents the caller may see (their library); others are skipped while ranking, never evicted.
     */
    public Result search(String query, RankingAlgorithm algorithm, int limit, java.util.function.LongPredicate allowed,
                         Function<Collection<Long>, Set<Long>> liveDocuments) {
        Set<Long> evicted = new LinkedHashSet<>();
        SearchOutcome outcome = engine.search(query, algorithm, limit, allowed);
        for (int pass = 0; pass < MAX_PASSES; pass++) {
            List<Long> candidates = outcome.results().stream().map(ScoredDocument::documentId).toList();
            if (candidates.isEmpty()) {
                break;
            }
            Set<Long> live = liveDocuments.apply(candidates);
            Set<Long> stale = new HashSet<>(candidates);
            stale.removeAll(live);
            if (stale.isEmpty()) {
                return new Result(outcome, evicted);
            }
            stale.forEach(index::removeDocument);
            evicted.addAll(stale);
            outcome = engine.search(query, algorithm, limit, allowed);
        }
        // Last resort: drop anything still unconfirmed rather than ever returning it.
        List<Long> remaining = outcome.results().stream().map(ScoredDocument::documentId).toList();
        Set<Long> live = remaining.isEmpty() ? Set.of() : liveDocuments.apply(remaining);
        List<ScoredDocument> confirmed = outcome.results().stream().filter(r -> live.contains(r.documentId())).toList();
        int dropped = outcome.results().size() - confirmed.size();
        return new Result(new SearchOutcome(outcome.queryTerms(), Math.max(0, outcome.totalMatches() - dropped), confirmed),
                evicted);
    }
}
