package com.nexus.search;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Merges the literal ranking with the meaning-expanded ranking (reciprocal rank fusion). A document found
 * only by meaning (no word in common with the query) still ranks; one found by both rises to the top.
 */
public final class MeaningFusion {

    /** Literal matches stay slightly ahead of meaning-only matches when they rank the same. */
    private static final double LITERAL_WEIGHT = 1.0;
    private static final double MEANING_WEIGHT = 0.9;

    private MeaningFusion() {
    }

    /**
     * Combines both lists (each score divided by that list's best score): a document strong in both rises to
     * the top, one found only by meaning keeps up to 90% of a literal match, and a weak match stays low.
     * The result score reads as a percentage of a perfect match in both lists.
     */
    public static SearchOutcome fuse(SearchOutcome literal, SearchOutcome meaning, int limit) {
        Map<Long, Double> score = new HashMap<>();
        Map<Long, Set<String>> terms = new HashMap<>();
        add(literal, LITERAL_WEIGHT, score, terms);
        add(meaning, MEANING_WEIGHT, score, terms);
        List<Long> order = new ArrayList<>(score.keySet());
        order.sort((a, b) -> {
            int c = Double.compare(score.get(b), score.get(a));
            return c != 0 ? c : Long.compare(a, b);
        });
        double max = LITERAL_WEIGHT + MEANING_WEIGHT;
        List<ScoredDocument> out = new ArrayList<>();
        for (Long id : order) {
            if (out.size() >= limit) break;
            double s = Math.round(score.get(id) / max * 10000.0) / 100.0;
            out.add(new ScoredDocument(id, s, new ArrayList<>(terms.get(id))));
        }
        Set<String> qTerms = new LinkedHashSet<>(literal.queryTerms());
        qTerms.addAll(meaning.queryTerms());
        int total = Math.max(score.size(), Math.max(literal.totalMatches(), meaning.totalMatches()));
        return new SearchOutcome(new ArrayList<>(qTerms), total, out);
    }

    private static void add(SearchOutcome o, double weight, Map<Long, Double> score, Map<Long, Set<String>> terms) {
        double best = o.results().stream().mapToDouble(ScoredDocument::score).max().orElse(0);
        if (best <= 0) return;
        for (ScoredDocument d : o.results()) {
            score.merge(d.documentId(), weight * d.score() / best, Double::sum);
            terms.computeIfAbsent(d.documentId(), k -> new LinkedHashSet<>()).addAll(d.matchedTerms());
        }
    }
}
