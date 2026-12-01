package com.nexus.indexing;

import java.util.Set;

/** English stop-word list (based on the classic SMART / Lucene lists, trimmed to common function words). */
public final class StopWords {

    private static final Set<String> WORDS = Set.of(
            "a", "about", "above", "after", "again", "against", "all", "am", "an", "and", "any", "are",
            "aren", "as", "at", "be", "because", "been", "before", "being", "below", "between", "both",
            "but", "by", "can", "cannot", "could", "couldn", "did", "didn", "do", "does", "doesn", "doing",
            "don", "down", "during", "each", "few", "for", "from", "further", "had", "hadn", "has", "hasn",
            "have", "haven", "having", "he", "her", "here", "hers", "herself", "him", "himself", "his",
            "how", "i", "if", "in", "into", "is", "isn", "it", "its", "itself", "just", "ll", "me", "might",
            "more", "most", "must", "mustn", "my", "myself", "no", "nor", "not", "now", "of", "off", "on",
            "once", "only", "or", "other", "ought", "our", "ours", "ourselves", "out", "over", "own", "re",
            "same", "shall", "shan", "she", "should", "shouldn", "so", "some", "such", "than", "that",
            "the", "their", "theirs", "them", "themselves", "then", "there", "these", "they", "this",
            "those", "through", "to", "too", "under", "until", "up", "us", "ve", "very", "was", "wasn",
            "we", "were", "weren", "what", "when", "where", "which", "while", "who", "whom", "why", "will",
            "with", "won", "would", "wouldn", "you", "your", "yours", "yourself", "yourselves", "also",
            "may", "via", "etc", "per", "within", "without", "upon", "yet", "s", "t", "d", "m");

    private StopWords() {
    }

    public static boolean isStopWord(String token) {
        return WORDS.contains(token);
    }

    public static int size() {
        return WORDS.size();
    }
}
