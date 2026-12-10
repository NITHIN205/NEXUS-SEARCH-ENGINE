package com.nexus.search;

import com.nexus.indexing.TextProcessor;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Builds a query-biased snippet from a document's real text.
 *
 * <p>The document is analyzed with the same pipeline used for indexing, so matches are detected
 * on stems (a query for "indexing" highlights "indexes" and "indexed"). A sliding window over the
 * token stream picks the passage that covers the most distinct query terms, then the most total
 * matches, and the passage is cut on word boundaries with highlight offsets relative to the
 * returned snippet text.
 */
public class SnippetGenerator {

    public record Highlight(int start, int end) {
    }

    /**
     * @param text          snippet text (whitespace collapsed, ellipses added when cut)
     * @param highlights    character ranges of matching words inside {@code text}
     * @param surfaceForms  stem -> first surface form seen in the document (lowercased)
     */
    public record Snippet(String text, List<Highlight> highlights, Map<String, String> surfaceForms) {
    }

    private final TextProcessor textProcessor;
    private final int windowWords;

    public SnippetGenerator(TextProcessor textProcessor) {
        this(textProcessor, 36);
    }

    public SnippetGenerator(TextProcessor textProcessor, int windowWords) {
        this.textProcessor = textProcessor;
        this.windowWords = windowWords;
    }

    /**
     * Where each term occurs in a document: term -> packed (position, start, end) triples in text order.
     * Computing this once per document and reusing it avoids re-analysing the whole text on every search.
     */
    public record TermLocations(Map<String, int[]> byTerm) {
    }

    public TermLocations locate(String content) {
        Map<String, int[]> packed = new HashMap<>();
        if (content == null || content.isEmpty()) {
            return new TermLocations(packed);
        }
        Map<String, int[]> growing = new HashMap<>();
        Map<String, Integer> sizes = new HashMap<>();
        for (TextProcessor.Token t : textProcessor.analyze(content)) {
            int[] arr = growing.get(t.term());
            int n = sizes.getOrDefault(t.term(), 0);
            if (arr == null) {
                arr = new int[6];
            } else if (n + 3 > arr.length) {
                arr = java.util.Arrays.copyOf(arr, arr.length * 2);
            }
            arr[n] = t.position();
            arr[n + 1] = t.start();
            arr[n + 2] = t.end();
            growing.put(t.term(), arr);
            sizes.put(t.term(), n + 3);
        }
        growing.forEach((term, arr) -> packed.put(term, java.util.Arrays.copyOf(arr, sizes.get(term))));
        return new TermLocations(packed);
    }

    public Snippet generate(String content, List<String> queryTerms) {
        return generate(content, queryTerms, locate(content));
    }

    public Snippet generate(String content, List<String> queryTerms, TermLocations locations) {
        if (content == null || content.isBlank()) {
            return new Snippet("", List.of(), Map.of());
        }
        Set<String> wanted = new HashSet<>(queryTerms);
        List<TextProcessor.Token> hits = new ArrayList<>();
        Map<String, String> surface = new LinkedHashMap<>();
        for (String term : wanted) {
            int[] at = locations.byTerm().get(term);
            if (at == null) continue;
            for (int i = 0; i < at.length; i += 3) {
                hits.add(new TextProcessor.Token(term, content.substring(at[i + 1], at[i + 2]), at[i], at[i + 1], at[i + 2]));
            }
        }
        hits.sort(java.util.Comparator.comparingInt(TextProcessor.Token::position));
        for (TextProcessor.Token token : hits) {
            surface.putIfAbsent(token.term(), token.surface().toLowerCase());
        }

        if (hits.isEmpty()) {
            return leadingSnippet(content, surface);
        }

        // Sliding window over hits, measured in word positions.
        int bestStart = 0;
        int bestDistinct = -1;
        int bestCount = -1;
        int right = 0;
        Map<String, Integer> inWindow = new LinkedHashMap<>();
        for (int left = 0; left < hits.size(); left++) {
            int windowEnd = hits.get(left).position() + windowWords;
            while (right < hits.size() && hits.get(right).position() < windowEnd) {
                inWindow.merge(hits.get(right).term(), 1, Integer::sum);
                right++;
            }
            int distinct = inWindow.size();
            int count = right - left;
            if (distinct > bestDistinct || (distinct == bestDistinct && count > bestCount)) {
                bestDistinct = distinct;
                bestCount = count;
                bestStart = left;
            }
            String leaving = hits.get(left).term();
            inWindow.computeIfPresent(leaving, (k, v) -> v == 1 ? null : v - 1);
        }

        TextProcessor.Token anchor = hits.get(bestStart);
        // Start a few words before the first hit so the passage reads naturally.
        int startChar = wordBoundaryBefore(content, anchor.start(), 8);
        int endChar = wordBoundaryAfter(content, startChar, windowWords + 8);

        StringBuilder text = new StringBuilder();
        List<Highlight> highlights = new ArrayList<>();
        boolean cutStart = startChar > 0;
        boolean cutEnd = endChar < content.length();
        if (cutStart) text.append("… ");
        int base = text.length();
        String passage = content.substring(startChar, endChar);
        // Collapse whitespace while tracking the offset mapping for highlights.
        int[] map = new int[passage.length() + 1];
        StringBuilder collapsed = new StringBuilder();
        boolean lastSpace = false;
        for (int i = 0; i < passage.length(); i++) {
            char c = passage.charAt(i);
            map[i] = collapsed.length();
            if (Character.isWhitespace(c)) {
                if (!lastSpace && collapsed.length() > 0) collapsed.append(' ');
                lastSpace = true;
            } else {
                collapsed.append(c);
                lastSpace = false;
            }
        }
        map[passage.length()] = collapsed.length();
        String body = collapsed.toString().strip();
        text.append(body);
        for (TextProcessor.Token hit : hits) {
            if (hit.start() >= startChar && hit.end() <= endChar) {
                int s = base + map[hit.start() - startChar];
                int e = base + map[hit.end() - startChar];
                if (e > s && e <= text.length()) highlights.add(new Highlight(s, e));
            }
        }
        if (cutEnd) text.append(" …");
        return new Snippet(text.toString(), highlights, surface);
    }

    private Snippet leadingSnippet(String content, Map<String, String> surface) {
        int end = wordBoundaryAfter(content, 0, windowWords);
        String body = content.substring(0, end).replaceAll("\\s+", " ").strip();
        return new Snippet(end < content.length() ? body + " …" : body, List.of(), surface);
    }

    /** Moves back {@code words} words from {@code from}, returning a word-start offset. */
    private static int wordBoundaryBefore(String s, int from, int words) {
        int i = from;
        int seen = 0;
        while (i > 0 && seen < words) {
            i--;
            while (i > 0 && Character.isWhitespace(s.charAt(i))) i--;
            while (i > 0 && !Character.isWhitespace(s.charAt(i - 1))) i--;
            seen++;
        }
        // Prefer starting at a sentence boundary if one is close.
        for (int k = i; k < from; k++) {
            char c = s.charAt(k);
            if ((c == '.' || c == '!' || c == '?' || c == '\n') && k + 1 < from) {
                int next = k + 1;
                while (next < from && Character.isWhitespace(s.charAt(next))) next++;
                return next;
            }
        }
        return Math.max(0, i);
    }

    /** Moves forward {@code words} words from {@code from}, returning an offset at a word end. */
    private static int wordBoundaryAfter(String s, int from, int words) {
        int i = from;
        int seen = 0;
        int n = s.length();
        while (i < n && seen < words) {
            while (i < n && Character.isWhitespace(s.charAt(i))) i++;
            while (i < n && !Character.isWhitespace(s.charAt(i))) i++;
            seen++;
        }
        return i;
    }
}
