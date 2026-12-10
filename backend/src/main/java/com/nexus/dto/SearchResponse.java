package com.nexus.dto;

import java.util.List;

/**
 * @param totalResults     documents matching at least one query term (before applying the limit)
 * @param returnedResults  number of results in this response
 * @param executionTimeMs  measured server time for the whole search (ranking + snippets + DB reads)
 * @param rankingTimeMs    measured time spent scoring postings in the inverted index
 * @param queryTerms       analyzed query terms (normalized, stop words removed, stemmed)
 * @param indexedDocuments collection size N at query time
 */
public record SearchResponse(String query,
                             String algorithm,
                             int totalResults,
                             int returnedResults,
                             double executionTimeMs,
                             double rankingTimeMs,
                             List<String> queryTerms,
                             int indexedDocuments,
                             List<SearchResultDto> results,
                             /* SEMANTIC mode: the words the query was also searched with, by meaning. */
                             List<String> meaningTerms,
                             /* "ai" (rewritten by the AI) or "related-words" (offline); null outside SEMANTIC mode. */
                             String meaningMethod) {
}
