package com.nexus.search;

/**
 * Okapi BM25.
 *
 * <pre>
 * score(t, d) = IDF(t) * tf * (k1 + 1) / (tf + k1 * (1 - b + b * |d| / avgdl))
 * IDF(t)      = ln(1 + (N - df + 0.5) / (df + 0.5))
 * </pre>
 *
 * The "+1" inside the logarithm (as used by Lucene) keeps IDF positive even for terms that occur
 * in more than half of the collection, so a matching document never scores below a non-match.
 */
public final class Bm25Scorer implements Scorer {

    public static final double DEFAULT_K1 = 1.5;
    public static final double DEFAULT_B = 0.75;

    private final double k1;
    private final double b;

    public Bm25Scorer() {
        this(DEFAULT_K1, DEFAULT_B);
    }

    public Bm25Scorer(double k1, double b) {
        if (k1 < 0) throw new IllegalArgumentException("k1 must be >= 0");
        if (b < 0 || b > 1) throw new IllegalArgumentException("b must be within [0, 1]");
        this.k1 = k1;
        this.b = b;
    }

    public double k1() {
        return k1;
    }

    public double b() {
        return b;
    }

    public static double idf(int documentFrequency, int totalDocuments) {
        return Math.log(1.0 + (totalDocuments - documentFrequency + 0.5) / (documentFrequency + 0.5));
    }

    @Override
    public double score(int tf, int documentLength, int df, int n, double averageLength) {
        if (tf <= 0 || df <= 0 || n <= 0) return 0.0;
        double avg = averageLength > 0 ? averageLength : 1.0;
        double norm = k1 * (1.0 - b + b * documentLength / avg);
        return idf(df, n) * (tf * (k1 + 1.0)) / (tf + norm);
    }
}
