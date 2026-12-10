package com.nexus.ai;

import com.nexus.indexing.TextProcessor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Finds the evidence inside one document for a question: for PDFs with page text, the best pages
 * (PostgreSQL full-text ranking) and the best passage on each, with its page number; otherwise the
 * best passages of the whole text. Also marks the single most relevant sentence to highlight.
 */
@Component
public class EvidenceRetriever {

    private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}]+");
    private static final Pattern SENTENCE_END = Pattern.compile("(?<=[.!?])\\s+(?=[\\p{Lu}\\p{N}(\"“])|\\n+");

    public record Evidence(String text, Integer page, double score, int highlightStart, int highlightEnd) {
    }

    private final JdbcTemplate jdbc;
    private final PassageSelector passages;
    private final TextProcessor textProcessor;

    public EvidenceRetriever(JdbcTemplate jdbc, PassageSelector passages, TextProcessor textProcessor) {
        this.jdbc = jdbc;
        this.passages = passages;
        this.textProcessor = textProcessor;
    }

    /** Up to {@code count} passages from the document, best first. */
    public List<Evidence> find(long documentId, String fullText, String question, List<String> stems, int count) {
        List<Evidence> out = new ArrayList<>();
        String orQuery = orQuery(question);
        if (orQuery != null) {
            List<Object[]> pages = jdbc.query("""
                    SELECT page_number, content FROM document_pages
                    WHERE document_id = ? AND search_vector @@ to_tsquery('english', ?)
                    ORDER BY ts_rank(search_vector, to_tsquery('english', ?), 1) DESC, page_number
                    LIMIT ?""",
                    (rs, i) -> new Object[]{rs.getInt(1), rs.getString(2)}, documentId, orQuery, orQuery, Math.max(3, count + 2));
            for (Object[] p : pages) {
                for (Passage passage : passages.select((String) p[1], stems, 1)) {
                    out.add(evidence(passage.text(), (Integer) p[0], passage.score(), stems));
                }
            }
        }
        if (out.isEmpty()) {
            for (Passage passage : passages.select(fullText, stems, count)) {
                out.add(evidence(passage.text(), null, passage.score(), stems));
            }
        }
        out.sort(Comparator.comparingDouble(Evidence::score).reversed());
        List<Evidence> chosen = new ArrayList<>();
        Set<Integer> pagesUsed = new HashSet<>();
        for (Evidence e : out) {
            if (chosen.size() >= count) break;
            if (e.page() != null && !pagesUsed.add(e.page())) continue;
            chosen.add(e);
        }
        return chosen;
    }

    private Evidence evidence(String text, Integer page, double score, List<String> stems) {
        int[] hl = bestSentence(text, stems);
        return new Evidence(text, page, score, hl[0], hl[1]);
    }

    /** [start, end) of the sentence covering the most distinct question terms. */
    int[] bestSentence(String text, List<String> stems) {
        Set<String> wanted = new HashSet<>(stems);
        int bestStart = 0;
        int bestEnd = Math.min(text.length(), 240);
        double best = -1;
        int start = 0;
        Matcher m = SENTENCE_END.matcher(text);
        List<int[]> spans = new ArrayList<>();
        while (m.find()) {
            spans.add(new int[]{start, m.start()});
            start = m.end();
        }
        spans.add(new int[]{start, text.length()});
        for (int[] span : spans) {
            if (span[1] - span[0] < 15) continue;
            String sentence = text.substring(span[0], span[1]);
            Set<String> distinct = new HashSet<>();
            int hits = 0;
            for (TextProcessor.Token t : textProcessor.analyze(sentence)) {
                if (wanted.contains(t.term())) {
                    distinct.add(t.term());
                    hits++;
                }
            }
            double score = distinct.size() * 10 + Math.min(hits, 10) - (span[1] - span[0]) / 400.0;
            if (score > best) {
                best = score;
                bestStart = span[0];
                bestEnd = span[1];
            }
        }
        return new int[]{bestStart, bestEnd};
    }

    /** "what is method overriding" -> "method | overriding" (alphanumeric words only, so safe for to_tsquery). */
    static String orQuery(String question) {
        List<String> words = new ArrayList<>();
        Matcher m = WORD.matcher(question.toLowerCase(Locale.ROOT));
        while (m.find() && words.size() < 12) {
            String w = m.group();
            if (w.length() > 1 && !com.nexus.indexing.StopWords.isStopWord(w) && !words.contains(w)) {
                words.add(w);
            }
        }
        return words.isEmpty() ? null : String.join(" | ", words);
    }
}
