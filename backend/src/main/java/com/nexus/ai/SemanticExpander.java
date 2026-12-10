package com.nexus.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.nexus.indexing.StopWords;
import com.nexus.indexing.TextProcessor;
import com.nexus.vault.Scope;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Meaning-based search: turns a query into the words the documents themselves would use, so pages are
 * found even when they share no word with the query ("stop a thread" -> interrupt, InterruptedException).
 * With the AI service: the model rewrites the query into textbook vocabulary (a HyDE-style rewrite).
 * In private mode or without AI: pseudo-relevance feedback — the words that dominate the best-matching
 * passages (offline, nothing leaves NEXUS).
 */
@Component
public class SemanticExpander {

    private static final Logger log = LoggerFactory.getLogger(SemanticExpander.class);
    private static final Pattern WORD = Pattern.compile("[\\p{L}][\\p{L}\\p{N}_]{2,}");

    public record Expansion(List<String> terms, String method) {
        public static final Expansion NONE = new Expansion(List.of(), "none");
    }

    private static final String SYSTEM = """
            You rewrite a student's search query into the vocabulary their textbook or lecture notes would use, so a
            keyword search finds the right pages even when the query uses different words.
            Return JSON: {"terms":["..."]} with 6-12 entries: technical terms, synonyms, method or class names (e.g.
            interrupt, InterruptedException), and short phrases a textbook would use for this idea. Do NOT repeat the
            query's own words. No explanations.
            """;

    private final LlmService llm;
    private final TextProcessor textProcessor;
    private final Map<String, Expansion> cache = Collections.synchronizedMap(new LinkedHashMap<>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Expansion> eldest) {
            return size() > 300;
        }
    });

    public SemanticExpander(LlmService llm, TextProcessor textProcessor) {
        this.llm = llm;
        this.textProcessor = textProcessor;
    }

    /** AI rewrite (cached); NONE when private mode is on or the AI is unavailable. */
    public Expansion aiExpand(String query) {
        if (Scope.current().privateMode() || !llm.isConfigured()) return Expansion.NONE;
        String key = query.strip().toLowerCase(Locale.ROOT);
        Expansion hit = cache.get(key);
        if (hit != null) return hit;
        try {
            JsonNode json = llm.generateJson(SYSTEM, "Query: " + query, 0.2);
            Set<String> own = new HashSet<>(textProcessor.queryTerms(query));
            List<String> terms = new ArrayList<>();
            for (JsonNode t : json.path("terms")) {
                String term = t.asText("").replaceAll("[()\\[\\]{}\"']", " ").replaceAll("\\s+", " ").strip();
                if (term.isEmpty() || term.length() > 60) continue;
                List<String> stems = textProcessor.queryTerms(term);
                if (stems.isEmpty() || own.containsAll(stems)) continue;
                if (!terms.contains(term)) terms.add(term);
                if (terms.size() >= 12) break;
            }
            Expansion e = new Expansion(terms, "ai");
            cache.put(key, e);
            return e;
        } catch (RuntimeException e) {
            log.warn("Meaning rewrite failed for '{}': {}", query, e.getMessage());
            return Expansion.NONE;
        }
    }

    /**
     * Offline expansion: the distinctive words of the passages that best match the query
     * (pseudo-relevance feedback). {@code docFreq} = how many indexed documents contain a stem.
     */
    private static final Set<String> CODE_WORDS = Set.of("public", "private", "protected", "static", "void", "class",
            "system", "println", "print", "main", "string", "args", "return", "import", "null", "true", "false", "this",
            "extends", "implements", "new", "final", "throws", "page", "unit", "chapter", "example", "figure");

    public Expansion feedbackExpand(String query, List<String> topTexts, java.util.function.ToIntFunction<String> docFreq, int documents) {
        Set<String> own = new HashSet<>(textProcessor.queryTerms(query));
        // Read only the neighbourhood of the query words: that is where the related vocabulary lives.
        List<String> windows = new ArrayList<>();
        for (String text : topTexts) {
            String lower = text.toLowerCase(Locale.ROOT);
            Matcher m = WORD.matcher(lower);
            int lastEnd = -1;
            while (m.find() && windows.size() < 40) {
                List<String> st = textProcessor.queryTerms(m.group());
                if (st.isEmpty() || !own.contains(st.get(0)) || m.start() < lastEnd) continue;
                int a = Math.max(0, m.start() - 260), b = Math.min(text.length(), m.end() + 260);
                windows.add(text.substring(a, b));
                lastEnd = b;
            }
        }
        Map<String, Integer> tf = new HashMap<>();
        Map<String, String> surface = new HashMap<>();
        for (String w0 : windows) {
            Matcher m = WORD.matcher(w0);
            while (m.find()) {
                String w = m.group();
                String lw = w.toLowerCase(Locale.ROOT);
                if (lw.length() < 4 || StopWords.isStopWord(lw) || CODE_WORDS.contains(lw)) continue;
                List<String> stems = textProcessor.queryTerms(lw);
                if (stems.isEmpty()) continue;
                String stem = stems.get(0);
                if (own.contains(stem)) continue;
                tf.merge(stem, 1, Integer::sum);
                surface.putIfAbsent(stem, w);
            }
        }
        double maxShare = documents >= 6 ? 0.34 : 0.75;
        List<Map.Entry<String, Double>> scored = new ArrayList<>();
        for (Map.Entry<String, Integer> e : tf.entrySet()) {
            int df = Math.max(1, docFreq.applyAsInt(e.getKey()));
            if (documents > 2 && (double) df / documents > maxShare) continue; // too common to carry meaning
            double idf = Math.log(1 + (double) documents / df);
            scored.add(Map.entry(e.getKey(), (1 + Math.log(e.getValue())) * idf));
        }
        scored.sort((a, b) -> Double.compare(b.getValue(), a.getValue()));
        Set<String> out = new LinkedHashSet<>();
        for (Map.Entry<String, Double> e : scored) {
            out.add(surface.get(e.getKey()));
            if (out.size() >= 6) break;
        }
        return new Expansion(new ArrayList<>(out), "related-words");
    }
}
