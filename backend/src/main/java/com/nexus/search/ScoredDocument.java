package com.nexus.search;

import java.util.List;

/** A ranked document: its id, relevance score and the query terms (stems) it matched. */
public record ScoredDocument(long documentId, double score, List<String> matchedTerms) {
}
