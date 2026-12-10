package com.nexus.pdf;

import com.fasterxml.jackson.databind.JsonNode;
import com.nexus.ai.LlmService;
import com.nexus.exception.InvalidRequestException;
import com.nexus.indexing.StopWords;
import com.nexus.indexing.TextProcessor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Collections;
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
 * Page-level search across every indexed PDF. Pages are found with Postgres full-text search (GIN index,
 * English stemming), so no PDF is loaded into memory; only the returned pages' text is read.
 * <p>
 * Semantic mode adds related concepts (synonyms, broader/narrower terms) proposed by the configured AI
 * model; pages that match only those concepts are labelled "related concept". Every filename, page number
 * and paragraph in a result comes from the stored page text — nothing is generated.
 */
@Service
public class PageSearchService {

    private static final Logger log = LoggerFactory.getLogger(PageSearchService.class);
    private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}]+");
    private static final int MAX_QUERY_WORDS = 12;
    private static final int PARAGRAPH_MAX = 700;

    private static final String EXPAND_SYSTEM = """
            You expand search queries for a document search engine (semantic search) over the user's own documents.
            Interpret the query in the subject area of those documents (use the document titles given), e.g. in
            programming notes "except" most likely means exceptions, not the English preposition. If the query
            looks like a partial or misspelled technical term, include the full term.
            List up to 8 closely related search terms a relevant passage might use instead: synonyms, the full form
            of abbreviations, closely related technical terms, broader/narrower concepts.
            Use 1-3 words each, in the language of the query. Do not repeat the query words.
            Reply with JSON only: {"related": ["...", "..."]}
            """;

    public record PageHit(int rank, long documentId, String filename, String title, int pageNumber, int pageCount,
                          String section, String paragraph, int paragraphOffset, List<String> matchedTerms,
                          String matchType, double score, double relevance, boolean ocr) {
    }

    public record PageSearchResponse(String query, boolean semantic, List<String> relatedTerms, long totalPages,
                                     long totalDocuments, int offset, List<PageHit> results, double executionMs,
                                     long pagesIndexed, long documentsWithPages, long pdfsWithoutPages) {
    }

    private final JdbcTemplate jdbc;
    private final TextProcessor textProcessor;
    private final LlmService llm;
    private final Map<String, List<String>> expansionCache = Collections.synchronizedMap(new LinkedHashMap<>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, List<String>> eldest) {
            return size() > 500;
        }
    });

    public PageSearchService(JdbcTemplate jdbc, TextProcessor textProcessor, LlmService llm) {
        this.jdbc = jdbc;
        this.textProcessor = textProcessor;
        this.llm = llm;
    }

    public PageSearchResponse search(String rawQuery, int limit, int offset, boolean semantic) {
        long t0 = System.nanoTime();
        String query = rawQuery == null ? "" : rawQuery.replaceAll("\\s+", " ").strip();
        if (query.isEmpty()) {
            throw new InvalidRequestException("Search query must not be empty.");
        }
        if (query.length() > 500) {
            throw new InvalidRequestException("Search query must be at most 500 characters.");
        }
        int lim = Math.max(1, Math.min(limit, 50));
        int off = Math.max(0, Math.min(offset, 1000));

        List<String> words = queryWords(query);
        List<String> related = semantic ? expand(query, words) : List.of();

        long pagesIndexed = count("SELECT count(*) FROM document_pages");
        long docsWithPages = count("SELECT count(DISTINCT document_id) FROM document_pages");
        long withoutPages = count("""
                SELECT count(*) FROM documents d LEFT JOIN pdf_processing p ON p.document_id = d.id
                WHERE d.file_type = 'PDF' AND (p.status IS NULL OR p.status IN ('NO_ORIGINAL', 'FAILED'))""");
        if (words.isEmpty()) {
            return new PageSearchResponse(query, semantic, related, 0, 0, off, List.of(), ms(t0), pagesIndexed, docsWithPages, withoutPages);
        }

        String andQ = String.join(" & ", words);
        String orQ = String.join(" | ", words);
        List<String> relatedQueries = related.stream().map(PageSearchService::phraseQuery).toList();
        String expQ = relatedQueries.isEmpty() ? orQ : String.join(" | ", relatedQueries);

        // Score = sum over query terms of idf(term) * (1 + ts_rank) for pages containing the term, so rare,
        // specific words count far more than common ones (BM25-style); related concepts count half.
        StringBuilder scoreSql = new StringBuilder("(0");
        List<Object> scoreParams = new ArrayList<>();
        double n = Math.max(1, pagesIndexed);
        Map<String, Double> weights = new LinkedHashMap<>();
        words.forEach(w -> weights.put(w, 1.0));
        relatedQueries.forEach(r -> weights.putIfAbsent(r, 0.5));
        for (Map.Entry<String, Double> e : weights.entrySet()) {
            Long dfBoxed = jdbc.queryForObject("SELECT count(*) FROM document_pages WHERE search_vector @@ to_tsquery('english', ?)",
                    Long.class, e.getKey());
            long df = dfBoxed == null ? 0 : dfBoxed;
            if (df == 0) {
                continue;
            }
            double idf = Math.log(1 + (n - df + 0.5) / (df + 0.5)) * e.getValue();
            scoreSql.append(" + ? * CASE WHEN p.search_vector @@ to_tsquery('english', ?) "
                    + "THEN 1 + 10 * ts_rank(p.search_vector, to_tsquery('english', ?), 1) ELSE 0 END");
            scoreParams.add(idf);
            scoreParams.add(e.getKey());
            scoreParams.add(e.getKey());
        }
        scoreSql.append(")");

        String cte = "WITH q AS (SELECT to_tsquery('english', ?) AS qa, to_tsquery('english', ?) AS qo, to_tsquery('english', ?) AS qe) ";
        // Only pages of documents in the caller's library (public library or their private workspace).
        long ws = com.nexus.vault.Scope.current().sqlWorkspace();
        String where = " FROM document_pages p JOIN documents d ON d.id = p.document_id CROSS JOIN q "
                + "WHERE d.status IN ('INDEXED', 'INDEXING') AND COALESCE(d.workspace_id, 0) = ? "
                + "AND (p.search_vector @@ q.qo OR p.search_vector @@ q.qe)";

        List<Long> counts = jdbc.query(cte + "SELECT count(*), count(DISTINCT p.document_id)" + where,
                (rs, i) -> List.of(rs.getLong(1), rs.getLong(2)), andQ, orQ, expQ, ws).get(0);

        List<Object> params = new ArrayList<>(List.of(andQ, orQ, expQ));
        params.addAll(scoreParams);
        params.add(ws);
        params.add(lim);
        params.add(off);
        List<Row> rows = jdbc.query(cte + """
                        SELECT p.document_id, p.page_number, p.content, p.ocr, d.original_filename, d.title,
                               COALESCE(pp.page_count, 0) AS page_count,
                        """ + scoreSql + """
                         AS score,
                               p.search_vector @@ q.qa AS all_terms, p.search_vector @@ q.qo AS any_term
                        """ + where.replace(" CROSS JOIN q ", " LEFT JOIN pdf_processing pp ON pp.document_id = p.document_id CROSS JOIN q ")
                        + " ORDER BY score DESC, p.document_id, p.page_number LIMIT ? OFFSET ?",
                (rs, i) -> new Row(rs.getLong(1), rs.getInt(2), rs.getString(3), rs.getBoolean(4), rs.getString(5),
                        rs.getString(6), rs.getInt(7), rs.getDouble(8), rs.getBoolean(9), rs.getBoolean(10)),
                params.toArray());

        Set<String> queryStems = new HashSet<>(textProcessor.queryTerms(query));
        Set<String> relatedStems = new HashSet<>();
        related.forEach(r -> relatedStems.addAll(textProcessor.queryTerms(r)));
        relatedStems.removeAll(queryStems);

        double top = rows.isEmpty() ? 1 : Math.max(rows.get(0).score, 1e-9);
        List<PageHit> hits = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            Row r = rows.get(i);
            Best best = bestParagraph(r.content, queryStems, relatedStems);
            String matchType = r.allTerms ? "ALL_TERMS" : r.anyTerm ? "SOME_TERMS" : "RELATED_CONCEPT";
            hits.add(new PageHit(off + i + 1, r.documentId, r.filename, r.title, r.page, r.pageCount,
                    section(r.content, best.offset), best.text, best.offset, best.matched, matchType,
                    round(r.score), round(Math.min(1.0, r.score / top)), r.ocr));
        }
        log.info("Page search '{}' ({}): {} page(s) in {} PDF(s)", query, semantic ? "semantic" : "keyword", counts.get(0), counts.get(1));
        return new PageSearchResponse(query, semantic, related, counts.get(0), counts.get(1), off, hits, ms(t0),
                pagesIndexed, docsWithPages, withoutPages);
    }

    // ---------------------------------------------------------------- query building

    /** Lowercase alphanumeric words of the query; stop words dropped unless nothing else remains. */
    static List<String> queryWords(String query) {
        List<String> all = new ArrayList<>();
        Matcher m = WORD.matcher(query.toLowerCase(Locale.ROOT));
        while (m.find() && all.size() < 40) {
            all.add(m.group());
        }
        List<String> content = all.stream().filter(w -> !StopWords.isStopWord(w)).distinct().toList();
        List<String> chosen = content.isEmpty() ? all.stream().distinct().toList() : content;
        return chosen.size() > MAX_QUERY_WORDS ? chosen.subList(0, MAX_QUERY_WORDS) : chosen;
    }

    /** "method overriding" -> "(method <-> overriding)"; words are alphanumeric only, so this is safe for to_tsquery. */
    private static String phraseQuery(String phrase) {
        List<String> w = new ArrayList<>();
        Matcher m = WORD.matcher(phrase.toLowerCase(Locale.ROOT));
        while (m.find()) {
            w.add(m.group());
        }
        return w.size() == 1 ? w.get(0) : "(" + String.join(" <-> ", w) + ")";
    }

    /** Related concepts for semantic search, from the AI model (cached). Empty when AI is unavailable. */
    private List<String> expand(String query, List<String> words) {
        if (!llm.isConfigured() || words.isEmpty() || com.nexus.vault.Scope.current().privateMode()) {
            return List.of();
        }
        String key = com.nexus.vault.Scope.current().sqlWorkspace() + "|" + query.toLowerCase(Locale.ROOT);
        List<String> cached = expansionCache.get(key);
        if (cached != null) {
            return cached;
        }
        List<String> out = new ArrayList<>();
        try {
            List<String> titles = jdbc.queryForList("""
                    SELECT d.title FROM documents d WHERE d.status = 'INDEXED' AND COALESCE(d.workspace_id, 0) = ?
                    ORDER BY d.uploaded_at DESC LIMIT 40""", String.class, com.nexus.vault.Scope.current().sqlWorkspace());
            JsonNode json = llm.generateJson(EXPAND_SYSTEM,
                    "Document titles: " + String.join("; ", titles) + "\nQuery: \"" + query + "\"", 0.2);
            Set<String> seen = new LinkedHashSet<>(words);
            for (JsonNode n : json.path("related")) {
                String t = n.asText("").toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N} ]", " ").replaceAll("\\s+", " ").strip();
                if (t.isEmpty() || t.length() > 40 || t.split(" ").length > 3 || !seen.add(t)) {
                    continue;
                }
                Long df = jdbc.queryForObject("SELECT count(*) FROM (SELECT 1 FROM document_pages "
                        + "WHERE search_vector @@ to_tsquery('english', ?) LIMIT 1) x", Long.class, phraseQuery(t));
                if (df == null || df == 0) {
                    continue; // never claim a related concept that no page contains
                }
                out.add(t);
                if (out.size() >= 8) {
                    break;
                }
            }
        } catch (RuntimeException e) {
            log.info("Semantic expansion unavailable for '{}': {}", query, e.getMessage());
            return List.of(); // keyword search still works
        }
        expansionCache.put(key, out);
        return out;
    }

    // ---------------------------------------------------------------- result text

    private record Row(long documentId, int page, String content, boolean ocr, String filename, String title,
                       int pageCount, double score, boolean allTerms, boolean anyTerm) {
    }

    record Best(String text, int offset, List<String> matched) {
    }

    /** The paragraph of the page that best matches the query (exact text from the page). */
    Best bestParagraph(String content, Set<String> queryStems, Set<String> relatedStems) {
        List<int[]> spans = paragraphSpans(content);
        int bestIdx = -1;
        double bestScore = -1;
        for (int i = 0; i < spans.size(); i++) {
            int[] span = spans.get(i);
            String text = content.substring(span[0], span[1]);
            Set<String> distinctQ = new HashSet<>();
            Set<String> distinctR = new HashSet<>();
            int hits = 0;
            for (TextProcessor.Token t : textProcessor.analyze(text)) {
                if (queryStems.contains(t.term())) {
                    distinctQ.add(t.term());
                    hits++;
                } else if (relatedStems.contains(t.term())) {
                    distinctR.add(t.term());
                    hits++;
                }
            }
            // A heading alone is a weaker answer than a paragraph of text.
            double weight = isHeading(text.strip()) ? 0.6 : 1.0;
            double score = (distinctQ.size() * 10 + distinctR.size() * 4 + Math.min(hits, 15)) * weight;
            if (score > bestScore) {
                bestScore = score;
                bestIdx = i;
            }
        }
        if (bestIdx < 0) {
            String t = flatten(content);
            return new Best(t.length() > PARAGRAPH_MAX ? t.substring(0, PARAGRAPH_MAX) + " …" : t, 0, List.of());
        }
        // A heading (or very short line) is extended with the text that follows it.
        int from = spans.get(bestIdx)[0];
        int to = spans.get(bestIdx)[1];
        for (int j = bestIdx + 1; j < spans.size() && to - from < 220; j++) {
            to = spans.get(j)[1];
        }
        String text = content.substring(from, to);
        Set<String> surface = new LinkedHashSet<>();
        for (TextProcessor.Token t : textProcessor.analyze(text)) {
            if (queryStems.contains(t.term()) || relatedStems.contains(t.term())) {
                surface.add(t.surface());
            }
        }
        return new Best(trimAroundHits(flatten(text), surface), from, new ArrayList<>(surface));
    }

    /** Joins the lines of a paragraph with spaces (whitespace only; the words are unchanged). */
    private static String flatten(String text) {
        StringBuilder sb = new StringBuilder();
        for (String para : text.strip().split("\\n\\s*\\n")) {
            String joined = para.replaceAll("\\s*\\n\\s*", " ").strip();
            if (!joined.isEmpty()) {
                if (sb.length() > 0) sb.append('\n');
                sb.append(joined);
            }
        }
        return sb.toString();
    }

    /** Splits a page into paragraphs (blank lines), and long paragraphs into ~5-line groups. */
    static List<int[]> paragraphSpans(String content) {
        List<int[]> out = new ArrayList<>();
        Matcher m = Pattern.compile("\\n\\s*\\n").matcher(content);
        int start = 0;
        List<int[]> blocks = new ArrayList<>();
        while (m.find()) {
            blocks.add(new int[]{start, m.start()});
            start = m.end();
        }
        blocks.add(new int[]{start, content.length()});
        for (int[] b : blocks) {
            if (b[1] - b[0] <= PARAGRAPH_MAX) {
                if (content.substring(b[0], b[1]).isBlank()) continue;
                out.add(b);
                continue;
            }
            // Long block: group lines into windows of about 5 lines.
            int s = b[0];
            int lines = 0;
            for (int i = b[0]; i < b[1]; i++) {
                if (content.charAt(i) == '\n' && ++lines >= 5) {
                    out.add(new int[]{s, i});
                    s = i + 1;
                    lines = 0;
                }
            }
            if (s < b[1] && !content.substring(s, b[1]).isBlank()) out.add(new int[]{s, b[1]});
        }
        return out;
    }

    private static String trimAroundHits(String text, Set<String> surface) {
        String t = text.strip();
        if (t.length() <= PARAGRAPH_MAX) {
            return t;
        }
        int first = -1;
        String lower = t.toLowerCase(Locale.ROOT);
        for (String s : surface) {
            int i = lower.indexOf(s.toLowerCase(Locale.ROOT));
            if (i >= 0 && (first < 0 || i < first)) first = i;
        }
        int from = Math.max(0, (first < 0 ? 0 : first) - 150);
        int sp = t.lastIndexOf(' ', from);
        from = from == 0 ? 0 : Math.max(0, sp + 1);
        int to = Math.min(t.length(), from + PARAGRAPH_MAX);
        int sp2 = t.indexOf(' ', to);
        to = sp2 < 0 || sp2 - to > 40 ? to : sp2;
        return (from > 0 ? "… " : "") + t.substring(from, to).strip() + (to < t.length() ? " …" : "");
    }

    private static final Pattern NUMBERED = Pattern.compile("^(?:(?:unit|chapter|section|module|part|lecture)\\s+\\w+|\\d+(?:\\.\\d+)*\\.?)\\b.*", Pattern.CASE_INSENSITIVE);

    /**
     * The heading of the section containing {@code offset}: the closest heading-like line above it on the
     * page (or the first one on the page). Taken verbatim from the page; null when the page has none.
     */
    static String section(String content, int offset) {
        String[] lines = content.split("\n");
        String before = null;
        String first = null;
        int pos = 0;
        for (String raw : lines) {
            String line = raw.strip();
            if (isHeading(line)) {
                if (first == null) first = line;
                if (pos <= offset) before = line;
            }
            pos += raw.length() + 1;
            if (pos > offset && before != null) break;
        }
        String h = before != null ? before : first;
        return h == null ? null : h.length() > 120 ? h.substring(0, 120) + "…" : h;
    }

    static boolean isHeading(String line) {
        if (line.length() < 3 || line.length() > 90) return false;
        if (!line.chars().anyMatch(Character::isLetter)) return false;
        char last = line.charAt(line.length() - 1);
        if (last == ',' || last == ';' || last == '=' || last == '{' || last == '}' || last == '(' ) return false;
        String[] words = line.split("\\s+");
        if (words.length > 12) return false;
        if (NUMBERED.matcher(line).matches() && last != '.' && words.length <= 10 && Character.isLetter(line.replaceAll("^[\\d.\\s]+", "x").charAt(0))) {
            return true;
        }
        long letters = line.chars().filter(Character::isLetter).count();
        long upper = line.chars().filter(Character::isUpperCase).count();
        if (letters >= 4 && upper == letters && last != '.') return true; // ALL CAPS
        if (last == '.' || last == '?' || last == ')') return false;
        int capitalised = 0;
        int considered = 0;
        for (String w : words) {
            if (w.length() < 4 || !Character.isLetter(w.charAt(0))) continue;
            considered++;
            if (Character.isUpperCase(w.charAt(0))) capitalised++;
        }
        return considered >= 1 && words.length <= 8 && capitalised == considered && line.endsWith(":") == false
                || (words.length <= 4 && line.endsWith(":") && Character.isUpperCase(line.charAt(0)));
    }

    private long count(String sql) {
        Long n = jdbc.queryForObject(sql, Long.class);
        return n == null ? 0 : n;
    }

    private static double ms(long t0) {
        return Math.round((System.nanoTime() - t0) / 1_000.0) / 1000.0;
    }

    private static double round(double v) {
        return Math.round(v * 10000.0) / 10000.0;
    }
}
