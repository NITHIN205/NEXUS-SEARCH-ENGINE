package com.nexus.search;

/**
 * TF-IDF with smoothed inverse document frequency.
 *
 * <pre>
 * TF(t, d)  = count(t, d) / |d|                    (relative term frequency)
 * IDF(t)    = ln((N + 1) / (df + 1)) + 1           (smoothed, always >= 1)
 * score     = sum over query terms of TF * IDF
 * </pre>
 */
public final class TfIdfScorer implements Scorer {

    public static double idf(int documentFrequency, int totalDocuments) {
        return Math.log((totalDocuments + 1.0) / (documentFrequency + 1.0)) + 1.0;
    }

    @Override
    public double score(int tf, int documentLength, int df, int n, double averageLength) {
        if (tf <= 0 || documentLength <= 0 || n <= 0) return 0.0;
        double termFrequency = (double) tf / documentLength;
        return termFrequency * idf(df, n);
    }
}
