package com.nexus.indexing;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The text-analysis pipeline shared by indexing and querying:
 *
 * <ol>
 *   <li>Tokenize on runs of Unicode letters/digits (punctuation is a separator).</li>
 *   <li>Normalize each token: Unicode NFKD, strip diacritics, lowercase.</li>
 *   <li>Drop stop words and noise tokens (single letters, over-long tokens).</li>
 *   <li>Stem with the Porter algorithm.</li>
 * </ol>
 *
 * Tokens keep their character offsets in the original text so snippets can be highlighted.
 */
public final class TextProcessor {

    private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}]+");
    private static final Pattern MARKS = Pattern.compile("\\p{M}+");
    private static final int MAX_TOKEN_LENGTH = 64;

    private final PorterStemmer stemmer = new PorterStemmer();

    /** A kept, stemmed token. {@code position} is the ordinal of the word in the original text. */
    public record Token(String term, String surface, int position, int start, int end) {
    }

    /** Normalizes one raw word: NFKD, strip combining marks, lowercase (locale independent). */
    public String normalize(String word) {
        String decomposed = Normalizer.normalize(word, Normalizer.Form.NFKD);
        return MARKS.matcher(decomposed).replaceAll("").toLowerCase(Locale.ROOT);
    }

    /** Returns the index term for a raw word, or {@code null} when the word is filtered out. */
    public String toTerm(String rawWord) {
        String normalized = normalize(rawWord);
        if (normalized.isEmpty() || normalized.length() > MAX_TOKEN_LENGTH) {
            return null;
        }
        if (normalized.length() == 1 && !Character.isDigit(normalized.charAt(0))) {
            return null;
        }
        if (StopWords.isStopWord(normalized)) {
            return null;
        }
        String stemmed = stemmer.stem(normalized);
        return stemmed == null || stemmed.isEmpty() ? null : stemmed;
    }

    /** Full analysis of a text, returning kept tokens in order. */
    public List<Token> analyze(String text) {
        List<Token> tokens = new ArrayList<>();
        if (text == null || text.isEmpty()) {
            return tokens;
        }
        Matcher matcher = WORD.matcher(text);
        int position = 0;
        while (matcher.find()) {
            String raw = matcher.group();
            String term = toTerm(raw);
            if (term != null) {
                tokens.add(new Token(term, raw, position, matcher.start(), matcher.end()));
            }
            position++;
        }
        return tokens;
    }

    /** Builds term statistics for a document. */
    public ProcessedDocument process(String text) {
        Map<String, List<Integer>> positions = new LinkedHashMap<>();
        List<Token> tokens = analyze(text);
        for (Token token : tokens) {
            positions.computeIfAbsent(token.term(), t -> new ArrayList<>()).add(token.position());
        }
        Map<String, Integer> frequencies = new LinkedHashMap<>();
        positions.forEach((term, list) -> frequencies.put(term, list.size()));
        return new ProcessedDocument(frequencies, positions, tokens.size());
    }

    /** Distinct query terms, in the order the user typed them. */
    public List<String> queryTerms(String query) {
        LinkedHashSet<String> terms = new LinkedHashSet<>();
        for (Token token : analyze(query)) {
            terms.add(token.term());
        }
        return new ArrayList<>(terms);
    }
}
