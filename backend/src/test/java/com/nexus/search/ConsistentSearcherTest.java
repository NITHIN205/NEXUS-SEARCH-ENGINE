package com.nexus.search;

import com.nexus.indexing.InvertedIndex;
import com.nexus.indexing.TextProcessor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ConsistentSearcherTest {

    private final TextProcessor processor = new TextProcessor();
    private InvertedIndex index;
    private ConsistentSearcher searcher;
    /** Simulates the documents table: ids that exist with status INDEXED. */
    private Set<Long> database;

    @BeforeEach
    void setUp() {
        index = new InvertedIndex();
        index.addDocument(1, processor.process("Distributed systems primer: replication and partitioning."));
        index.addDocument(2, processor.process("Raft keeps the distributed system consistent with a quorum."));
        index.addDocument(3, processor.process("Kubernetes scheduling in large distributed systems."));
        index.addDocument(4, processor.process("Tomato pasta with basil."));
        searcher = new ConsistentSearcher(new SearchEngine(index, processor, new Bm25Scorer()), index);
        database = new HashSet<>(Set.of(1L, 2L, 3L, 4L));
    }

    private Set<Long> live(java.util.Collection<Long> ids) {
        return ids.stream().filter(database::contains).collect(Collectors.toSet());
    }

    private List<Long> ids(SearchOutcome outcome) {
        return outcome.results().stream().map(ScoredDocument::documentId).toList();
    }

    @Test
    @DisplayName("Consistent index: results untouched, nothing evicted")
    void consistent() {
        ConsistentSearcher.Result r = searcher.search("distributed systems", RankingAlgorithm.BM25, 10, this::live);
        assertEquals(3, r.outcome().totalMatches());
        assertTrue(r.evicted().isEmpty());
        assertFalse(ids(r.outcome()).contains(4L));
    }

    @Test
    @DisplayName("Document removed from the database outside the app is never returned or counted")
    void staleDocumentEvicted() {
        database.remove(2L); // e.g. deleted with manual SQL; in-memory postings still present
        ConsistentSearcher.Result r = searcher.search("distributed systems", RankingAlgorithm.BM25, 10, this::live);
        assertFalse(ids(r.outcome()).contains(2L));
        assertEquals(2, r.outcome().totalMatches());
        assertEquals(Set.of(2L), r.evicted());
        assertFalse(index.contains(2L), "stale postings removed from the in-memory index");
        // Second search no longer needs any eviction.
        assertTrue(searcher.search("raft quorum", RankingAlgorithm.TF_IDF, 10, this::live).outcome().results().isEmpty());
    }

    @Test
    @DisplayName("Stale documents beyond the first page are also cleaned up")
    void manyStale() {
        database.clear();
        ConsistentSearcher.Result r = searcher.search("distributed systems", RankingAlgorithm.BM25, 1, this::live);
        assertTrue(r.outcome().results().isEmpty());
        assertEquals(0, r.outcome().totalMatches());
    }

    @Test
    @DisplayName("Empty index returns an empty outcome")
    void emptyIndex() {
        index.clear();
        ConsistentSearcher.Result r = searcher.search("distributed systems", RankingAlgorithm.BM25, 10, this::live);
        assertEquals(0, r.outcome().totalMatches());
        assertTrue(r.outcome().results().isEmpty());
    }
}
