package com.nexus.ai;

import com.nexus.indexing.TextProcessor;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Picks the passages of a document that best match the question, using the same analysis
 * (normalize, tokenize, stop words, Porter stem) as the inverted index.
 */
@Component
public class PassageSelector {

    static final int WINDOW_CHARS = 900;
    static final int STEP_CHARS = 450;

    private final TextProcessor textProcessor;

    public PassageSelector(TextProcessor textProcessor) {
        this.textProcessor = textProcessor;
    }

    public List<Passage> select(String content, List<String> queryTerms, int count) {
        if (content == null || content.isBlank() || count <= 0) {
            return List.of();
        }
        String text = content.replaceAll("[\\t\\x0B\\f\\r ]+", " ").replaceAll("\\n{3,}", "\n\n").strip();
        Set<String> wanted = new HashSet<>(queryTerms);
        List<Passage> windows = new ArrayList<>();
        for (int start = 0; start < text.length(); start += STEP_CHARS) {
            int s = alignStart(text, start);
            int e = alignEnd(text, Math.min(text.length(), s + WINDOW_CHARS));
            if (e <= s) {
                continue;
            }
            String window = text.substring(s, e).strip();
            windows.add(new Passage(window, s, score(window, wanted)));
            if (s + WINDOW_CHARS >= text.length()) {
                break;
            }
        }
        if (windows.isEmpty()) {
            return List.of();
        }
        List<Passage> ranked = new ArrayList<>(windows);
        ranked.sort(Comparator.comparingDouble(Passage::score).reversed().thenComparingInt(Passage::start));
        List<Passage> chosen = new ArrayList<>();
        for (Passage p : ranked) {
            if (chosen.size() >= count) {
                break;
            }
            boolean overlaps = chosen.stream().anyMatch(c -> Math.abs(c.start() - p.start()) < WINDOW_CHARS);
            if (!overlaps && (p.score() > 0 || chosen.isEmpty())) {
                chosen.add(p);
            }
        }
        chosen.sort(Comparator.comparingInt(Passage::start));
        return chosen;
    }

    private double score(String window, Set<String> wanted) {
        if (wanted.isEmpty()) {
            return 0;
        }
        Set<String> distinct = new HashSet<>();
        int hits = 0;
        for (TextProcessor.Token token : textProcessor.analyze(window)) {
            if (wanted.contains(token.term())) {
                hits++;
                distinct.add(token.term());
            }
        }
        // Coverage of different question terms matters more than repeating one term.
        return distinct.size() * 10.0 + Math.min(hits, 20);
    }

    private static int alignStart(String text, int pos) {
        if (pos <= 0) {
            return 0;
        }
        int limit = Math.min(text.length(), pos + 120);
        for (int i = pos; i < limit; i++) {
            char c = text.charAt(i);
            if ((c == '.' || c == '\n' || c == '?' || c == '!') && i + 1 < text.length()) {
                return i + 1;
            }
        }
        int space = text.indexOf(' ', pos);
        return space < 0 || space >= limit ? pos : space + 1;
    }

    private static int alignEnd(String text, int pos) {
        if (pos >= text.length()) {
            return text.length();
        }
        int floor = Math.max(0, pos - 150);
        for (int i = pos; i > floor; i--) {
            char c = text.charAt(i - 1);
            if (c == '.' || c == '\n' || c == '?' || c == '!') {
                return i;
            }
        }
        int space = text.lastIndexOf(' ', pos);
        return space <= floor ? pos : space;
    }
}
