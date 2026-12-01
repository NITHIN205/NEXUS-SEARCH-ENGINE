package com.nexus.search;

import java.util.Locale;

/** Ranking functions supported by the engine. */
public enum RankingAlgorithm {
    BM25("BM25"),
    TF_IDF("TF-IDF");

    private final String label;

    RankingAlgorithm(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }

    /** Accepts "BM25", "TF-IDF", "TF_IDF", "tfidf" (case-insensitive). */
    public static RankingAlgorithm fromString(String value) {
        if (value == null || value.isBlank()) {
            return BM25;
        }
        String normalized = value.trim().toUpperCase(Locale.ROOT).replace("-", "").replace("_", "");
        return switch (normalized) {
            case "BM25" -> BM25;
            case "TFIDF" -> TF_IDF;
            default -> throw new IllegalArgumentException("Unknown ranking algorithm: " + value);
        };
    }
}
