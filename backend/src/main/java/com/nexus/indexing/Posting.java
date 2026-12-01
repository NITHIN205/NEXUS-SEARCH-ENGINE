package com.nexus.indexing;

/**
 * One entry of a posting list: a document in which a term occurs.
 *
 * @param documentId    document identifier
 * @param termFrequency number of occurrences of the term in the document
 * @param positions     word positions of each occurrence (ascending)
 */
public record Posting(long documentId, int termFrequency, int[] positions) {
}
