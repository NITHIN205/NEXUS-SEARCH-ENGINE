package com.nexus.insights;

import com.fasterxml.jackson.databind.JsonNode;
import com.nexus.ai.AiException;
import com.nexus.ai.EvidenceRetriever;
import com.nexus.ai.LlmService;
import com.nexus.entity.Document;
import com.nexus.entity.DocumentContent;
import com.nexus.entity.DocumentStatus;
import com.nexus.exception.DocumentNotFoundException;
import com.nexus.exception.InvalidRequestException;
import com.nexus.indexing.StopWords;
import com.nexus.indexing.TextProcessor;
import com.nexus.repository.DocumentContentRepository;
import com.nexus.repository.DocumentRepository;
import com.nexus.vault.AuditService;
import com.nexus.vault.Scope;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Study and analysis tools over the user's documents: Quiz me, Compare two documents and the
 * Contradiction finder. Every item points to a real page; AI-written quotes that do not occur in the
 * cited passage are discarded, so nothing fabricated is shown.
 */
@Service
public class InsightsService {

    private static final Logger log = LoggerFactory.getLogger(InsightsService.class);
    private static final Pattern WORD = Pattern.compile("[\\p{L}][\\p{L}\\p{N}'-]{2,}");
    private static final Pattern SENTENCE = Pattern.compile("(?<=[.!?])\\s+(?=[\\p{Lu}\\p{N}(\"“])|\\n{2,}");

    private final DocumentRepository documents;
    private final DocumentContentRepository contents;
    private final JdbcTemplate jdbc;
    private final EvidenceRetriever evidence;
    private final TextProcessor textProcessor;
    private final LlmService llm;
    private final AuditService audit;

    public InsightsService(DocumentRepository documents, DocumentContentRepository contents, JdbcTemplate jdbc,
                           EvidenceRetriever evidence, TextProcessor textProcessor, LlmService llm, AuditService audit) {
        this.documents = documents;
        this.contents = contents;
        this.jdbc = jdbc;
        this.evidence = evidence;
        this.textProcessor = textProcessor;
        this.llm = llm;
        this.audit = audit;
    }

    // ================================================================ shared

    private record Piece(Document doc, Integer page, String text) {
    }

    /** Indexed documents in the caller's library: the requested ones, or all when none are given. */
    private List<Document> library(List<Long> ids) {
        Scope scope = Scope.current();
        List<Document> docs = (ids == null || ids.isEmpty())
                ? documents.findByStatus(DocumentStatus.INDEXED)
                : documents.findAllById(ids);
        List<Document> out = docs.stream().filter(d -> d.getStatus() == DocumentStatus.INDEXED && scope.matches(d)).toList();
        if (ids != null && !ids.isEmpty() && out.size() != new HashSet<>(ids).size()) {
            throw new DocumentNotFoundException(ids.get(0));
        }
        return out;
    }

    private Document one(long id) {
        List<Document> d = library(List.of(id));
        return d.get(0);
    }

    private String content(long id) {
        return contents.findById(id).map(DocumentContent::getContent).orElse("");
    }

    /** Passages about {@code topic} from each document (page-aware). */
    private List<Piece> aboutTopic(List<Document> docs, String topic, int perDoc, int max) {
        List<String> stems = textProcessor.queryTerms(topic);
        List<Piece> out = new ArrayList<>();
        for (Document d : docs) {
            for (EvidenceRetriever.Evidence e : evidence.find(d.getId(), content(d.getId()), topic, stems, perDoc)) {
                if (e.score() > 0) out.add(new Piece(d, e.page(), trim(e.text(), 1100)));
            }
            if (out.size() >= max) break;
        }
        return out.size() > max ? out.subList(0, max) : out;
    }

    /** Evenly spread pages (or text chunks) across the documents, for quizzes without a topic. */
    private List<Piece> spread(List<Document> docs, int max) {
        List<Piece> out = new ArrayList<>();
        int perDoc = Math.max(1, (int) Math.ceil(max / (double) Math.max(1, docs.size())));
        for (Document d : docs) {
            List<Object[]> pages = jdbc.query("""
                    SELECT page_number, content FROM document_pages WHERE document_id = ? AND length(content) > 300
                    ORDER BY page_number""", (rs, i) -> new Object[]{rs.getInt(1), rs.getString(2)}, d.getId());
            if (!pages.isEmpty()) {
                for (int k = 0; k < perDoc && k < pages.size(); k++) {
                    Object[] p = pages.get((int) ((k + 0.5) * pages.size() / Math.min(perDoc, pages.size())));
                    out.add(new Piece(d, (Integer) p[0], trim((String) p[1], 1100)));
                }
            } else {
                String text = content(d.getId());
                int chunks = Math.max(1, text.length() / 1000);
                for (int k = 0; k < perDoc && k < chunks; k++) {
                    int at = (int) ((k + 0.5) * text.length() / Math.min(perDoc, chunks));
                    int start = Math.max(0, text.lastIndexOf('\n', at) + 1);
                    out.add(new Piece(d, null, trim(text.substring(start, Math.min(text.length(), start + 1100)), 1100)));
                }
            }
        }
        return out.size() > max ? out.subList(0, max) : out;
    }

    private static List<InsightDtos.SourceRef> refs(List<Piece> pieces) {
        List<InsightDtos.SourceRef> refs = new ArrayList<>();
        for (int i = 0; i < pieces.size(); i++) {
            Piece p = pieces.get(i);
            refs.add(new InsightDtos.SourceRef(i + 1, p.doc().getId(), p.doc().getTitle(), p.doc().getOriginalFilename(), p.page(), p.text()));
        }
        return refs;
    }

    private static String numbered(List<Piece> pieces) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < pieces.size(); i++) {
            Piece p = pieces.get(i);
            sb.append("[").append(i + 1).append("] ").append(p.doc().getTitle())
                    .append(p.page() != null ? " (page " + p.page() + ")" : "").append("\n").append(p.text()).append("\n\n");
        }
        return sb.toString();
    }

    /** True when the quote really occurs in the passage (ignoring case, punctuation and spacing). */
    public static boolean quoted(String quote, String passage) {
        if (quote == null) return false;
        String q = norm(quote);
        return q.length() >= 12 && norm(passage).contains(q);
    }

    private static String norm(String s) {
        return s.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", " ").strip();
    }

    private static String trim(String s, int max) {
        String t = s.replaceAll("[ \\t]+", " ").strip();
        return t.length() > max ? t.substring(0, max) + " …" : t;
    }

    private void requireAi(String feature) {
        if (Scope.current().privateMode()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "PRIVATE_MODE",
                    feature + " needs the AI service. Turn off private mode to use it.");
        }
        if (!llm.isConfigured()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED", "NEXUS AI is not configured.");
        }
    }

    private static int source(JsonNode n, int count) {
        int i = n.asInt(0);
        return i >= 1 && i <= count ? i : 0;
    }

    private static List<Integer> sources(JsonNode arr, int count) {
        List<Integer> out = new ArrayList<>();
        if (arr.isArray()) arr.forEach(x -> { int i = source(x, count); if (i > 0 && !out.contains(i)) out.add(i); });
        else { int i = source(arr, count); if (i > 0) out.add(i); }
        return out;
    }

    private static String text(JsonNode n, int max) {
        String t = n.asText("").replaceAll("\\s+", " ").strip();
        return t.length() > max ? t.substring(0, max) + "…" : t;
    }

    // ================================================================ Quiz me

    private static final String QUIZ_SYSTEM = """
            You write exam-style multiple-choice questions for a student, ONLY from the numbered source passages.
            Return JSON: {"questions":[{"question":"...","options":["...","...","...","..."],"answer":0,
              "explanation":"why the answer is right, one or two sentences","source":1,
              "quote":"an EXACT phrase of 8-25 words copied from that source that proves the answer"}]}
            Rules: exactly 4 options, one correct; plausible wrong options; test understanding (concepts, how and why),
            not trivia like page numbers; every question must be answerable from its source; copy the quote exactly.
            """;

    public InsightDtos.QuizResponse quiz(InsightDtos.QuizRequest r) {
        int count = r.count() == null ? 5 : Math.max(3, Math.min(r.count(), 10));
        List<Document> docs = library(r.documentIds());
        if (docs.isEmpty()) throw new InvalidRequestException("There are no indexed documents to quiz you on yet.");
        String topic = r.topic() == null ? "" : r.topic().strip();
        List<Piece> pieces = topic.isEmpty() ? spread(docs, Math.min(8, count + 3)) : aboutTopic(docs, topic, 2, Math.min(8, count + 3));
        if (pieces.isEmpty()) throw new InvalidRequestException("Your documents don't mention \"" + topic + "\". Try another topic.");
        audit.record("QUIZ", docs.size() == 1 ? docs.get(0).getId() : null, topic.isEmpty() ? docs.size() + " document(s)" : topic);
        List<InsightDtos.SourceRef> refs = refs(pieces);

        if (Scope.current().privateMode() || !llm.isConfigured()) {
            return new InsightDtos.QuizResponse(cloze(pieces, refs, count), refs, true, "fill-in-the-blank (no AI service)");
        }
        JsonNode json = llm.generateJson(QUIZ_SYSTEM, "Write " + count + " questions"
                + (topic.isEmpty() ? "" : " about \"" + topic + "\"") + ".\n\nSources:\n" + numbered(pieces), 0.5);
        List<InsightDtos.QuizQuestion> qs = new ArrayList<>();
        for (JsonNode q : json.path("questions")) {
            int src = source(q.path("source"), refs.size());
            List<String> opts = new ArrayList<>();
            q.path("options").forEach(o -> opts.add(text(o, 200)));
            int ans = q.path("answer").asInt(-1);
            String quote = text(q.path("quote"), 400);
            if (src == 0 || opts.size() != 4 || ans < 0 || ans > 3 || text(q.path("question"), 400).isEmpty()) continue;
            if (!quoted(quote, refs.get(src - 1).passage())) continue; // drop anything not provable from the page
            qs.add(new InsightDtos.QuizQuestion(text(q.path("question"), 400), opts, ans, text(q.path("explanation"), 500),
                    quote, refs.get(src - 1), "MULTIPLE_CHOICE"));
            if (qs.size() >= count) break;
        }
        if (qs.size() < Math.min(3, count)) {
            qs.addAll(cloze(pieces, refs, count - qs.size()));
        }
        log.info("Quiz: {} question(s) from {} passage(s)", qs.size(), pieces.size());
        return new InsightDtos.QuizResponse(qs, refs, false, llm.model());
    }

    /** Fill-in-the-blank questions made directly from document sentences (private mode / fallback). */
    private List<InsightDtos.QuizQuestion> cloze(List<Piece> pieces, List<InsightDtos.SourceRef> refs, int count) {
        Map<String, Integer> freq = new HashMap<>();
        List<Object[]> sentences = new ArrayList<>();
        for (int i = 0; i < pieces.size(); i++) {
            for (String raw : SENTENCE.split(pieces.get(i).text())) {
                String s = raw.replaceAll("\\s+", " ").strip();
                if (s.length() < 50 || s.length() > 260 || !readable(s)) continue;
                sentences.add(new Object[]{i, s});
                Matcher m = WORD.matcher(s);
                while (m.find()) {
                    String w = m.group().toLowerCase(Locale.ROOT);
                    if (w.length() >= 5 && !StopWords.isStopWord(w)) freq.merge(w, 1, Integer::sum);
                }
            }
        }
        List<String> pool = new ArrayList<>(freq.keySet());
        Random random = new Random(pieces.hashCode());
        Collections.shuffle(sentences, random);
        List<InsightDtos.QuizQuestion> out = new ArrayList<>();
        Set<String> usedAnswers = new HashSet<>();
        for (Object[] s : sentences) {
            if (out.size() >= count) break;
            String sentence = (String) s[1];
            String key = null;
            Matcher m = WORD.matcher(sentence);
            int bestLen = 0;
            while (m.find()) {
                String w = m.group();
                String lw = w.toLowerCase(Locale.ROOT);
                if (lw.length() >= 6 && !StopWords.isStopWord(lw) && !usedAnswers.contains(lw) && lw.length() > bestLen) {
                    key = w;
                    bestLen = lw.length();
                }
            }
            if (key == null) continue;
            String answer = key;
            List<String> distractors = new ArrayList<>(pool.stream()
                    .filter(w -> !w.equalsIgnoreCase(answer) && Math.abs(w.length() - answer.length()) <= 4).toList());
            Collections.shuffle(distractors, random);
            if (distractors.size() < 3) continue;
            List<String> options = new ArrayList<>(List.of(answer.toLowerCase(Locale.ROOT), distractors.get(0), distractors.get(1), distractors.get(2)));
            Collections.shuffle(options, random);
            usedAnswers.add(answer.toLowerCase(Locale.ROOT));
            String blanked = sentence.replaceFirst("\\b" + Pattern.quote(answer) + "\\b", "_____");
            out.add(new InsightDtos.QuizQuestion("Fill in the blank: " + blanked, options,
                    options.indexOf(answer.toLowerCase(Locale.ROOT)), "The sentence in your document reads: \"" + sentence + "\"",
                    sentence, refs.get((Integer) s[0]), "FILL_IN"));
        }
        return out;
    }

    // ================================================================ Compare two documents

    private static final String COMPARE_SYSTEM = """
            Compare how two documents (A and B) treat a topic, using ONLY the numbered passages. Sources marked (A)
            come from document A, (B) from document B. Return JSON:
            {"summary":"2-3 sentence overview of how A and B differ on the topic",
             "both":[{"text":"point both documents make","sources":[1,4]}],
             "onlyA":[{"text":"point only A covers","sources":[2]}],
             "onlyB":[{"text":"point only B covers","sources":[5]}],
             "differences":[{"aspect":"short label","a":"what A says","b":"what B says","sources":[1,5]}]}
            Every point must cite the source numbers that support it; never invent content. Up to 5 items per list.
            """;

    public InsightDtos.CompareResponse compare(InsightDtos.CompareRequest r) {
        if (r.documentA() == r.documentB()) throw new InvalidRequestException("Pick two different documents.");
        Document a = one(r.documentA());
        Document b = one(r.documentB());
        String topic = r.topic() == null || r.topic().isBlank() ? null : r.topic().strip();
        List<Piece> pa = topic == null ? spread(List.of(a), 4) : aboutTopic(List.of(a), topic, 4, 4);
        List<Piece> pb = topic == null ? spread(List.of(b), 4) : aboutTopic(List.of(b), topic, 4, 4);
        if (pa.isEmpty() || pb.isEmpty()) {
            throw new InvalidRequestException((pa.isEmpty() ? a.getTitle() : b.getTitle()) + " does not mention \"" + topic + "\".");
        }
        List<Piece> all = new ArrayList<>(pa);
        all.addAll(pb);
        List<InsightDtos.SourceRef> refs = refs(all);
        audit.record("COMPARE", null, a.getOriginalFilename() + " vs " + b.getOriginalFilename());
        int splitAt = pa.size();

        if (Scope.current().privateMode() || !llm.isConfigured()) {
            return extractiveCompare(a, b, topic, pa, pb, refs);
        }
        StringBuilder prompt = new StringBuilder("Topic: ").append(topic == null ? "the documents' main ideas" : topic)
                .append("\nDocument A: ").append(a.getTitle()).append("\nDocument B: ").append(b.getTitle()).append("\n\nSources:\n");
        for (int i = 0; i < all.size(); i++) {
            Piece p = all.get(i);
            prompt.append("[").append(i + 1).append("] (").append(i < splitAt ? "A" : "B").append(")")
                    .append(p.page() != null ? " page " + p.page() : "").append("\n").append(p.text()).append("\n\n");
        }
        JsonNode json = llm.generateJson(COMPARE_SYSTEM, prompt.toString(), 0.3);
        int n = refs.size();
        java.util.function.Function<JsonNode, List<InsightDtos.Point>> points = arr -> {
            List<InsightDtos.Point> out = new ArrayList<>();
            for (JsonNode p : arr) {
                List<Integer> s = sources(p.path("sources"), n);
                String t = text(p.path("text"), 400);
                if (!t.isEmpty() && !s.isEmpty() && out.size() < 5) out.add(new InsightDtos.Point(t, s));
            }
            return out;
        };
        List<InsightDtos.Point> onlyA = points.apply(json.path("onlyA")).stream()
                .filter(p -> p.sources().stream().allMatch(i -> i <= splitAt)).toList();
        List<InsightDtos.Point> onlyB = points.apply(json.path("onlyB")).stream()
                .filter(p -> p.sources().stream().allMatch(i -> i > splitAt)).toList();
        List<InsightDtos.Difference> diffs = new ArrayList<>();
        for (JsonNode d : json.path("differences")) {
            List<Integer> s = sources(d.path("sources"), n);
            if (s.isEmpty() || diffs.size() >= 5) continue;
            diffs.add(new InsightDtos.Difference(text(d.path("aspect"), 80), text(d.path("a"), 400), text(d.path("b"), 400), s));
        }
        return new InsightDtos.CompareResponse(topic, a.getTitle(), b.getTitle(), text(json.path("summary"), 800),
                points.apply(json.path("both")), onlyA, onlyB, diffs, refs, false, llm.model());
    }

    /** Private mode: shared and unique key terms of the two documents' passages. */
    private InsightDtos.CompareResponse extractiveCompare(Document a, Document b, String topic, List<Piece> pa, List<Piece> pb,
                                                          List<InsightDtos.SourceRef> refs) {
        Map<String, Integer> ta = keyTerms(pa);
        Map<String, Integer> tb = keyTerms(pb);
        List<String> both = ta.keySet().stream().filter(tb::containsKey).limit(12).toList();
        List<String> onlyA = ta.keySet().stream().filter(t -> !tb.containsKey(t)).limit(10).toList();
        List<String> onlyB = tb.keySet().stream().filter(t -> !ta.containsKey(t)).limit(10).toList();
        List<Integer> srcA = new ArrayList<>();
        for (int i = 1; i <= pa.size(); i++) srcA.add(i);
        List<Integer> srcB = new ArrayList<>();
        for (int i = pa.size() + 1; i <= refs.size(); i++) srcB.add(i);
        List<Integer> srcAll = new ArrayList<>(srcA);
        srcAll.addAll(srcB);
        return new InsightDtos.CompareResponse(topic, a.getTitle(), b.getTitle(),
                "Private mode: compared by the key terms each document uses" + (topic == null ? "" : " about \"" + topic + "\"")
                        + ". Open the passages below to read each side.",
                both.isEmpty() ? List.of() : List.of(new InsightDtos.Point("Both use: " + String.join(", ", both), srcAll)),
                onlyA.isEmpty() ? List.of() : List.of(new InsightDtos.Point("Only " + a.getTitle() + " uses: " + String.join(", ", onlyA), srcA)),
                onlyB.isEmpty() ? List.of() : List.of(new InsightDtos.Point("Only " + b.getTitle() + " uses: " + String.join(", ", onlyB), srcB)),
                List.of(), refs, true, "key-term comparison (no AI service)");
    }

    /** Real prose (not OCR noise or a list of keywords): normal share of small words, no heavy repetition. */
    static boolean readable(String sentence) {
        String[] words = sentence.toLowerCase(Locale.ROOT).split("[^\\p{L}]+");
        int total = 0, stop = 0;
        Map<String, Integer> seen = new HashMap<>();
        for (String w : words) {
            if (w.isEmpty()) continue;
            total++;
            if (StopWords.isStopWord(w)) stop++;
            if (seen.merge(w, 1, Integer::sum) >= 3 && !StopWords.isStopWord(w)) return false;
        }
        return total >= 8 && stop >= total * 0.2;
    }

    private static Map<String, Integer> keyTerms(List<Piece> pieces) {
        Map<String, Integer> f = new HashMap<>();
        for (Piece p : pieces) {
            Matcher m = WORD.matcher(p.text());
            while (m.find()) {
                String w = m.group().toLowerCase(Locale.ROOT);
                if (w.length() >= 5 && !StopWords.isStopWord(w)) f.merge(w, 1, Integer::sum);
            }
        }
        Map<String, Integer> sorted = new LinkedHashMap<>();
        f.entrySet().stream().filter(e -> e.getValue() >= 2)
                .sorted(Map.Entry.<String, Integer>comparingByValue().reversed()).limit(40)
                .forEach(e -> sorted.put(e.getKey(), e.getValue()));
        return sorted;
    }

    // ================================================================ Contradiction finder

    private static final String CONTRA_SYSTEM = """
            You check a set of numbered passages from DIFFERENT documents for statements that contradict or
            conflict with each other about the topic (different definitions, opposite claims, different numbers,
            incompatible rules). Return JSON:
            {"contradictions":[{"about":"short label","a":{"source":1,"quote":"EXACT words copied from source 1"},
               "b":{"source":3,"quote":"EXACT words copied from source 3"},
               "explanation":"why these conflict, one or two sentences","severity":"high|medium|low"}],
             "agreements":[{"text":"a point several documents agree on","sources":[1,3]}]}
            Only report real conflicts between different sources; differences in wording or level of detail are not
            contradictions. Quotes must be copied exactly (8-30 words). Return an empty list if there are none.
            """;

    public InsightDtos.ContradictionResponse contradictions(InsightDtos.ContradictionRequest r) {
        requireAi("The contradiction finder");
        String topic = r.topic() == null ? "" : r.topic().strip();
        if (topic.isEmpty()) throw new InvalidRequestException("Enter a topic to check, e.g. \"normalization\".");
        List<Document> docs = library(r.documentIds());
        List<Piece> pieces = aboutTopic(docs, topic, 2, 14);
        Set<Long> docIds = new LinkedHashSet<>();
        pieces.forEach(p -> docIds.add(p.doc().getId()));
        List<InsightDtos.SourceRef> refs = refs(pieces);
        audit.record("CONTRADICTIONS", null, topic);
        if (docIds.size() < 2) {
            return new InsightDtos.ContradictionResponse(topic, List.of(), List.of(), docIds.size(), refs, llm.model());
        }
        JsonNode json = llm.generateJson(CONTRA_SYSTEM, "Topic: " + topic + "\n\nSources:\n" + numbered(pieces), 0.1);
        int n = refs.size();
        List<InsightDtos.Contradiction> found = new ArrayList<>();
        for (JsonNode c : json.path("contradictions")) {
            int sa = source(c.path("a").path("source"), n);
            int sb = source(c.path("b").path("source"), n);
            String qa = text(c.path("a").path("quote"), 500);
            String qb = text(c.path("b").path("quote"), 500);
            if (sa == 0 || sb == 0 || sa == sb) continue;
            InsightDtos.SourceRef ra = refs.get(sa - 1);
            InsightDtos.SourceRef rb = refs.get(sb - 1);
            if (ra.documentId() == rb.documentId() && java.util.Objects.equals(ra.page(), rb.page())) continue;
            if (!quoted(qa, ra.passage()) || !quoted(qb, rb.passage())) continue; // both sides must really be in the documents
            String sev = c.path("severity").asText("medium").toLowerCase(Locale.ROOT);
            found.add(new InsightDtos.Contradiction(text(c.path("about"), 80), new InsightDtos.Claim(qa, ra),
                    new InsightDtos.Claim(qb, rb), text(c.path("explanation"), 500),
                    List.of("high", "medium", "low").contains(sev) ? sev : "medium"));
        }
        List<InsightDtos.Point> agreements = new ArrayList<>();
        for (JsonNode p : json.path("agreements")) {
            List<Integer> s = sources(p.path("sources"), n);
            String t = text(p.path("text"), 400);
            if (!t.isEmpty() && s.size() >= 2 && agreements.size() < 5) agreements.add(new InsightDtos.Point(t, s));
        }
        log.info("Contradictions '{}': {} found across {} document(s)", topic, found.size(), docIds.size());
        return new InsightDtos.ContradictionResponse(topic, found, agreements, docIds.size(), refs, llm.model());
    }
}
