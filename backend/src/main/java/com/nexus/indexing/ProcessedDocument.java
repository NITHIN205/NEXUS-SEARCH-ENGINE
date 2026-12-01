package com.nexus.indexing;

import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * Result of running the analysis pipeline over a document.
 *
 * @param termFrequencies stemmed term -> number of occurrences
 * @param positions       stemmed term -> word positions in the original text
 * @param length          number of indexed tokens (the document length used by BM25 / TF-IDF)
 */
public record ProcessedDocument(Map<String, Integer> termFrequencies,
                                Map<String, List<Integer>> positions,
                                int length) {

    public ProcessedDocument {
        termFrequencies = Collections.unmodifiableMap(termFrequencies);
        positions = Collections.unmodifiableMap(positions);
    }

    public int uniqueTerms() {
        return termFrequencies.size();
    }
}
