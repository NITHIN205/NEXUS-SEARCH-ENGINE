package com.nexus.search;

import com.nexus.indexing.InvertedIndex;
import com.nexus.indexing.Posting;
import com.nexus.indexing.TextProcessor;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.PriorityQueue;

/**
 * Term-at-a-time query evaluation over the inverted index.
 *
 * <p>For every analyzed query term the engine walks its posting list once and accumulates the
 * per-document contribution from the selected {@link Scorer}. Only documents that contain at
 * least one query term are ever touched, which is what makes an inverted index efficient. The
 * top-k documents are then selected with a bounded min-heap.
 */
public class SearchEngine {

    private final InvertedIndex index;
    private final TextProcessor textProcessor;
    private final Bm25Scorer bm25;
    private final TfIdfScorer tfIdf = new TfIdfScorer();

    public SearchEngine(InvertedIndex index, TextProcessor textProcessor, Bm25Scorer bm25) {
        this.index = index;
        this.textProcessor = textProcessor;
        this.bm25 = bm25;
    }

    public SearchOutcome search(String query, RankingAlgorithm algorithm, int limit) {
        return searchTerms(textProcessor.queryTerms(query), algorithm, limit, null);
    }

    /** As {@link #search}, ranking only documents accepted by {@code allowed} (null = every document). */
    public SearchOutcome search(String query, RankingAlgorithm algorithm, int limit, java.util.function.LongPredicate allowed) {
        return searchTerms(textProcessor.queryTerms(query), algorithm, limit, allowed);
    }

    public SearchOutcome searchTerms(List<String> queryTerms, RankingAlgorithm algorithm, int limit) {
        return searchTerms(queryTerms, algorithm, limit, null);
    }

    public SearchOutcome searchTerms(List<String> queryTerms, RankingAlgorithm algorithm, int limit,
                                     java.util.function.LongPredicate allowed) {
        if (limit <= 0) throw new IllegalArgumentException("limit must be positive");
        Scorer scorer = algorithm == RankingAlgorithm.TF_IDF ? tfIdf : bm25;

        return index.read(() -> {
            int n = index.documentCount();
            double avgdl = index.averageDocumentLength();
            Map<Long, double[]> scores = new HashMap<>();
            Map<Long, List<String>> matched = new HashMap<>();

            for (String term : queryTerms) {
                Map<Long, Posting> list = index.postings(term);
                int df = list.size();
                if (df == 0) continue;
                for (Posting posting : list.values()) {
                    long id = posting.documentId();
                    if (allowed != null && !allowed.test(id)) continue;
                    double contribution = scorer.score(posting.termFrequency(), index.documentLength(id), df, n, avgdl);
                    scores.computeIfAbsent(id, k -> new double[1])[0] += contribution;
                    matched.computeIfAbsent(id, k -> new ArrayList<>()).add(term);
                }
            }

            Comparator<ScoredDocument> byRelevance = Comparator.comparingDouble(ScoredDocument::score)
                    .thenComparing(Comparator.comparingLong(ScoredDocument::documentId).reversed());
            PriorityQueue<ScoredDocument> heap = new PriorityQueue<>(byRelevance);
            scores.forEach((id, score) -> {
                heap.offer(new ScoredDocument(id, score[0], List.copyOf(matched.get(id))));
                if (heap.size() > limit) heap.poll();
            });
            List<ScoredDocument> top = new ArrayList<>(heap);
            top.sort(byRelevance.reversed());
            return new SearchOutcome(List.copyOf(queryTerms), scores.size(), top);
        });
    }
}
