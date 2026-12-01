package com.nexus.search;

/**
 * Scores one (term, document) pair. The final document score is the sum over all query terms
 * that occur in the document.
 */
public interface Scorer {

    /**
     * @param termFrequency      occurrences of the term in the document
     * @param documentLength     indexed tokens in the document
     * @param documentFrequency  number of documents containing the term
     * @param totalDocuments     number of indexed documents (N)
     * @param averageLength      average document length in tokens
     */
    double score(int termFrequency, int documentLength, int documentFrequency,
                 int totalDocuments, double averageLength);
}
