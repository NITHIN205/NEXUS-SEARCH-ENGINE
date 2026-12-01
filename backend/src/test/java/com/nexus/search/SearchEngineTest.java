package com.nexus.search;

import com.nexus.indexing.InvertedIndex;
import com.nexus.indexing.TextProcessor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SearchEngineTest {

    private final TextProcessor processor = new TextProcessor();
    private InvertedIndex index;
    private SearchEngine engine;

    @BeforeEach
    void setUp() {
        index = new InvertedIndex();
        index.addDocument(1, processor.process(
                "Distributed systems coordinate many machines. Distributed consensus keeps replicas in agreement."));
        index.addDocument(2, processor.process(
                "A cooking guide for pasta, sauces and fresh bread baked at home."));
        index.addDocument(3, processor.process(
                "Operating systems schedule processes and manage memory for a single machine."));
        index.addDocument(4, processor.process(
                "Notes on distributed databases: partitioning, replication and the CAP theorem in systems at scale, "
                        + "with long digressions about storage engines, write-ahead logs, compaction and backups."));
        engine = new SearchEngine(index, processor, new Bm25Scorer());
    }

    @Test
    @DisplayName("BM25 ranks the most relevant document first and excludes non-matches")
    void bm25Ranking() {
        SearchOutcome outcome = engine.search("distributed systems", RankingAlgorithm.BM25, 10);
        assertEquals(List.of("distribut", "system"), outcome.queryTerms());
        assertEquals(3, outcome.totalMatches());
        List<ScoredDocument> results = outcome.results();
        assertEquals(1L, results.get(0).documentId());
        assertTrue(results.stream().noneMatch(r -> r.documentId() == 2L));
        for (int i = 1; i < results.size(); i++) {
            assertTrue(results.get(i - 1).score() >= results.get(i).score(), "scores must be descending");
        }
        assertEquals(List.of("distribut", "system"), results.get(0).matchedTerms());
    }

    @Test
    @DisplayName("BM25 score matches the formula computed by hand")
    void bm25Formula() {
        SearchOutcome outcome = engine.search("cooking", RankingAlgorithm.BM25, 10);
        assertEquals(1, outcome.results().size());
        int n = 4;
        int df = 1;
        int tf = 1;
        int dl = index.documentLength(2);
        double avgdl = index.averageDocumentLength();
        double idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        double expected = idf * tf * (1.5 + 1) / (tf + 1.5 * (1 - 0.75 + 0.75 * dl / avgdl));
        assertEquals(expected, outcome.results().get(0).score(), 1e-12);
    }

    @Test
    @DisplayName("TF-IDF score matches TF x IDF with smoothed IDF")
    void tfIdfFormula() {
        SearchOutcome outcome = engine.search("distributed", RankingAlgorithm.TF_IDF, 10);
        assertEquals(2, outcome.totalMatches());
        ScoredDocument top = outcome.results().get(0);
        assertEquals(1L, top.documentId());
        double idf = Math.log((4 + 1.0) / (2 + 1.0)) + 1.0;
        double expected = (2.0 / index.documentLength(1)) * idf;
        assertEquals(expected, top.score(), 1e-12);
    }

    @Test
    @DisplayName("Rare terms outweigh common ones (IDF)")
    void idfEffect() {
        double rare = Bm25Scorer.idf(1, 100);
        double common = Bm25Scorer.idf(90, 100);
        assertTrue(rare > common);
        assertTrue(common > 0, "BM25 IDF variant stays positive");
        assertTrue(TfIdfScorer.idf(1, 100) > TfIdfScorer.idf(90, 100));
    }

    @Test
    @DisplayName("Search is case-insensitive and ignores punctuation")
    void caseAndPunctuation() {
        SearchOutcome a = engine.search("DISTRIBUTED; Systems???", RankingAlgorithm.BM25, 10);
        SearchOutcome b = engine.search("distributed systems", RankingAlgorithm.BM25, 10);
        assertEquals(b.results(), a.results());
    }

    @Test
    @DisplayName("Respects the result limit but reports total matches")
    void limit() {
        SearchOutcome outcome = engine.search("systems", RankingAlgorithm.TF_IDF, 1);
        assertEquals(1, outcome.results().size());
        assertEquals(3, outcome.totalMatches());
        assertThrows(IllegalArgumentException.class, () -> engine.search("x", RankingAlgorithm.BM25, 0));
    }

    @Test
    @DisplayName("Deleted documents are no longer returned")
    void deletedNotSearchable() {
        index.removeDocument(1);
        SearchOutcome outcome = engine.search("distributed systems", RankingAlgorithm.BM25, 10);
        assertTrue(outcome.results().stream().noneMatch(r -> r.documentId() == 1L));
        assertEquals(2, outcome.totalMatches());
    }

    @Test
    @DisplayName("No matches and stop-word-only queries return empty results")
    void noMatches() {
        assertEquals(0, engine.search("quantum chromodynamics", RankingAlgorithm.BM25, 10).totalMatches());
        assertTrue(engine.search("the and of", RankingAlgorithm.BM25, 10).results().isEmpty());
    }

    @Test
    @DisplayName("Algorithm names parse leniently")
    void algorithmParsing() {
        assertEquals(RankingAlgorithm.TF_IDF, RankingAlgorithm.fromString("TF-IDF"));
        assertEquals(RankingAlgorithm.TF_IDF, RankingAlgorithm.fromString("tf_idf"));
        assertEquals(RankingAlgorithm.BM25, RankingAlgorithm.fromString("bm25"));
        assertThrows(IllegalArgumentException.class, () -> RankingAlgorithm.fromString("pagerank"));
    }
}
