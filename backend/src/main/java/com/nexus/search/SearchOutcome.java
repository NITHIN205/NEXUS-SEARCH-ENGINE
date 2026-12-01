package com.nexus.search;

import java.util.List;

/**
 * @param queryTerms   analyzed (normalized, stop-word filtered, stemmed) query terms
 * @param totalMatches number of documents matching at least one term (before the limit)
 * @param results      top documents, best first
 */
public record SearchOutcome(List<String> queryTerms, int totalMatches, List<ScoredDocument> results) {
}
