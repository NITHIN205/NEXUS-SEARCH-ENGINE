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
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * Discovery engine (literature-based discovery, the "ABC" model): document 1 links A to B, a different
 * document links B to C, and no page states A and C together, so NEXUS proposes "A may relate to C".
 * Every link is backed by an exact quote that is checked against its page; the hypotheses are clearly
 * labelled as ideas to test, not facts.
 */
@Service
public class DiscoveryService {

    private static final Logger log = LoggerFactory.getLogger(DiscoveryService.class);
    private static final int MAX_PASSAGES = 16;

    private final DocumentRepository documents;
    private final DocumentContentRepository contents;
    private final JdbcTemplate jdbc;
    private final EvidenceRetriever evidence;
    private final TextProcessor textProcessor;
    private final LlmService llm;
    private final AuditService audit;
    @org.springframework.beans.factory.annotation.Autowired
    private com.nexus.indexing.IndexService indexService;
    @org.springframework.beans.factory.annotation.Autowired
    private com.nexus.vault.DocumentScopes scopes;

    public DiscoveryService(DocumentRepository documents, DocumentContentRepository contents, JdbcTemplate jdbc,
                            EvidenceRetriever evidence, TextProcessor textProcessor, LlmService llm, AuditService audit) {
        this.documents = documents;
        this.contents = contents;
        this.jdbc = jdbc;
        this.evidence = evidence;
        this.textProcessor = textProcessor;
        this.llm = llm;
        this.audit = audit;
    }

    private record Piece(Document doc, Integer page, String text) {
    }

    private record Edge(String fromKey, String toKey, InsightDtos.Link link) {
    }

    private static final String EXTRACT = """
            Read the numbered passages and list the relationships they state between concepts: one thing causing,
            increasing, reducing, enabling, requiring, preventing, improving, affecting or leading to another.
            Return JSON: {"links":[{"from":"short concept","relation":"causes","to":"short concept","source":1,
              "quote":"EXACT words copied from that source (8-30 words) that state this relationship"}]}
            Rules: concepts are short noun phrases (1-4 words, lowercase, singular), named the SAME way every time
            they recur across passages so they can be matched; relation is one plain verb phrase; only relationships
            the passage actually states; copy quotes exactly; up to 4 links per passage.
            """;

    private static final String HYPOTHESIZE = """
            You help a student discover new ideas. Each numbered chain joins two facts from DIFFERENT documents through
            a shared concept (A -> B in one document, B -> C in another); no document states A and C together.
            For each chain propose the indirect connection between A and C as a hypothesis. Return JSON:
            {"hypotheses":[{"id":1,"statement":"one sentence: A may ... C (through B)","reasoning":"why the two facts
            suggest it, in 1-2 sentences","plausibility":"high|medium|low","test":"one concrete way to check it"}]}
            Be honest: if a chain is weak or the link is trivial, say low plausibility. Never present it as proven.
            """;

    public InsightDtos.DiscoveryResponse discover(InsightDtos.DiscoveryRequest r) {
        if (Scope.current().privateMode()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "PRIVATE_MODE",
                    "The discovery engine needs the AI service. Turn off private mode to use it.");
        }
        if (!llm.isConfigured()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED", "NEXUS AI is not configured.");
        }
        List<Document> docs = library(r.documentIds());
        if (docs.size() < 2) {
            throw new InvalidRequestException("The discovery engine needs at least two documents to connect.");
        }
        String topic = r.topic() == null ? "" : r.topic().strip();
        List<Piece> pieces = gather(docs, topic);
        Set<Long> docsRead = new HashSet<>();
        pieces.forEach(p -> docsRead.add(p.doc().getId()));
        if (docsRead.size() < 2) {
            throw new InvalidRequestException(topic.isEmpty() ? "Not enough readable text across your documents."
                    : "Only one document talks about \"" + topic + "\" — add a broader topic or leave it empty.");
        }
        audit.record("DISCOVER", null, topic.isEmpty() ? docsRead.size() + " documents" : topic);
        List<InsightDtos.SourceRef> refs = new ArrayList<>();
        StringBuilder prompt = new StringBuilder();
        for (int i = 0; i < pieces.size(); i++) {
            Piece p = pieces.get(i);
            refs.add(new InsightDtos.SourceRef(i + 1, p.doc().getId(), p.doc().getTitle(), p.doc().getOriginalFilename(), p.page(), p.text()));
            prompt.append('[').append(i + 1).append("] ").append(p.doc().getTitle())
                    .append(p.page() != null ? " (page " + p.page() + ")" : "").append('\n').append(p.text()).append("\n\n");
        }

        // 1. Verified links.
        List<Edge> edges = new ArrayList<>();
        JsonNode extracted = llm.generateJson(EXTRACT, (topic.isEmpty() ? "" : "Focus: " + topic + "\n\n") + "Passages:\n" + prompt, 0.1);
        for (JsonNode l : extracted.path("links")) {
            int src = l.path("source").asInt(0);
            if (src < 1 || src > refs.size()) continue;
            String from = concept(l.path("from").asText(""));
            String to = concept(l.path("to").asText(""));
            String relation = l.path("relation").asText("").strip().toLowerCase(Locale.ROOT);
            String quote = l.path("quote").asText("").replaceAll("\\s+", " ").strip();
            String fk = key(from), tk = key(to);
            if (from.isEmpty() || to.isEmpty() || relation.isEmpty() || fk.isEmpty() || tk.isEmpty() || fk.equals(tk)) continue;
            if (!InsightsService.quoted(quote, refs.get(src - 1).passage())) continue; // must really be on the page
            edges.add(new Edge(fk, tk, new InsightDtos.Link(from, relation.length() > 40 ? relation.substring(0, 40) : relation, to, quote, refs.get(src - 1))));
        }

        // 2. Chains across different documents: A -> B (doc 1), B -> C (doc 2), A != C.
        record Chain(Edge first, Edge second, String novelty) {
        }
        Set<String> direct = new HashSet<>();
        edges.forEach(e -> { direct.add(e.fromKey() + ">" + e.toKey()); direct.add(e.toKey() + ">" + e.fromKey()); });
        List<Chain> chains = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (Edge a : edges) {
            for (Edge b : edges) {
                if (a == b || !similar(a.toKey(), b.fromKey())) continue;
                if (a.link().source().documentId() == b.link().source().documentId()) continue;
                if (similar(a.fromKey(), b.toKey()) || direct.contains(a.fromKey() + ">" + b.toKey())) continue;
                String id = a.fromKey() + ">" + b.toKey();
                if (!seen.add(id)) continue;
                boolean together = statedTogether(a.link().from(), b.link().to());
                chains.add(new Chain(a, b, together ? "MENTIONED_TOGETHER" : "NEW"));
            }
        }
        chains.sort(Comparator.comparing((Chain c) -> !"NEW".equals(c.novelty())));
        List<Chain> top = chains.size() > 6 ? chains.subList(0, 6) : chains;

        // 3. Hypotheses phrased by the AI (template fallback).
        Map<Integer, JsonNode> phrased = new HashMap<>();
        if (!top.isEmpty()) {
            StringBuilder cp = new StringBuilder();
            for (int i = 0; i < top.size(); i++) {
                Chain c = top.get(i);
                cp.append(i + 1).append(". A = ").append(c.first().link().from()).append(", B = ").append(c.first().link().to())
                        .append(", C = ").append(c.second().link().to()).append("\n   Document 1 (").append(c.first().link().source().title())
                        .append("): \"").append(c.first().link().quote()).append("\"\n   Document 2 (").append(c.second().link().source().title())
                        .append("): \"").append(c.second().link().quote()).append("\"\n");
            }
            try {
                for (JsonNode h : llm.generateJson(HYPOTHESIZE, cp.toString(), 0.4).path("hypotheses")) {
                    phrased.put(h.path("id").asInt(0), h);
                }
            } catch (RuntimeException e) {
                log.warn("Hypothesis phrasing failed, using plain statements: {}", e.getMessage());
            }
        }
        List<InsightDtos.Hypothesis> hypotheses = new ArrayList<>();
        for (int i = 0; i < top.size(); i++) {
            Chain c = top.get(i);
            JsonNode h = phrased.get(i + 1);
            InsightDtos.Link f = c.first().link(), s = c.second().link();
            String statement = h != null && !h.path("statement").asText("").isBlank() ? clip(h.path("statement").asText(), 300)
                    : capital(f.from()) + " may affect " + s.to() + " through " + f.to() + ".";
            String plaus = h == null ? "medium" : h.path("plausibility").asText("medium").toLowerCase(Locale.ROOT);
            hypotheses.add(new InsightDtos.Hypothesis(statement,
                    h == null ? f.from() + " " + f.relation() + " " + f.to() + "; " + s.from() + " " + s.relation() + " " + s.to() + "." : clip(h.path("reasoning").asText(""), 500),
                    List.of("high", "medium", "low").contains(plaus) ? plaus : "medium",
                    h == null ? "" : clip(h.path("test").asText(""), 300), c.novelty(), f.to(), f, s));
        }
        log.info("Discovery '{}': {} verified link(s), {} chain(s) across {} document(s)", topic, edges.size(), chains.size(), docsRead.size());
        List<InsightDtos.Link> links = edges.stream().map(Edge::link).limit(40).toList();
        return new InsightDtos.DiscoveryResponse(topic.isEmpty() ? null : topic, hypotheses, links, docsRead.size(), refs, llm.model());
    }

    /** True when some page in the caller's library mentions both concepts (so the idea is not entirely new). */
    private boolean statedTogether(String a, String c) {
        try {
            Integer n = jdbc.queryForObject("""
                    SELECT count(*) FROM document_pages p JOIN documents d ON d.id = p.document_id
                    WHERE COALESCE(d.workspace_id, 0) = ? AND p.search_vector @@ plainto_tsquery('english', ?)
                      AND p.search_vector @@ plainto_tsquery('english', ?)""",
                    Integer.class, Scope.current().sqlWorkspace(), a, c);
            return n != null && n > 0;
        } catch (RuntimeException e) {
            return false;
        }
    }

    private List<Document> library(List<Long> ids) {
        Scope scope = Scope.current();
        List<Document> docs = (ids == null || ids.isEmpty()) ? documents.findByStatus(DocumentStatus.INDEXED) : documents.findAllById(ids);
        List<Document> out = docs.stream().filter(d -> d.getStatus() == DocumentStatus.INDEXED && scope.matches(d)).toList();
        if (ids != null && !ids.isEmpty() && out.size() != new HashSet<>(ids).size()) throw new DocumentNotFoundException(ids.get(0));
        return out;
    }

    /**
     * Concepts that occur in several (but not almost all) of the documents: the bridges a chain can run
     * through. Reading the pages about them makes cross-document links likely.
     */
    private List<String> bridgeConcepts(List<Document> docs) {
        java.util.function.LongPredicate allowed = scopes.allowedNow();
        Set<Long> chosen = new HashSet<>();
        docs.forEach(d -> chosen.add(d.getId()));
        java.util.function.LongPredicate inSet = id -> chosen.contains(id) && (allowed == null || allowed.test(id));
        int n = docs.size();
        return indexService.index().topTerms(400, inSet).stream()
                .filter(t -> t.term().length() >= 5 && t.documentFrequency() >= 2 && t.documentFrequency() <= Math.max(2, Math.ceil(n * 0.6)))
                .sorted(Comparator.comparingInt(com.nexus.indexing.InvertedIndex.TermStat::documentFrequency).reversed()
                        .thenComparing(Comparator.comparingLong(com.nexus.indexing.InvertedIndex.TermStat::totalFrequency).reversed()))
                .limit(6).map(com.nexus.indexing.InvertedIndex.TermStat::term).toList();
    }

    /** Topic passages from every document (or pages about shared concepts), at most two per document. */
    private List<Piece> gather(List<Document> docs, String topic) {
        if (topic.isEmpty()) {
            List<Piece> out = new ArrayList<>();
            Map<Long, Integer> perDocCount = new HashMap<>();
            Set<String> seenPages = new HashSet<>();
            for (String bridge : bridgeConcepts(docs)) {
                for (Document d : docs) {
                    if (out.size() >= MAX_PASSAGES) break;
                    if (perDocCount.getOrDefault(d.getId(), 0) >= 2) continue;
                    String text = contents.findById(d.getId()).map(DocumentContent::getContent).orElse("");
                    for (EvidenceRetriever.Evidence e : evidence.find(d.getId(), text, bridge, List.of(bridge), 1)) {
                        if (e.score() <= 0 || !seenPages.add(d.getId() + ":" + e.page() + ":" + e.text().hashCode())) continue;
                        out.add(new Piece(d, e.page(), trim(e.text())));
                        perDocCount.merge(d.getId(), 1, Integer::sum);
                    }
                }
            }
            if (out.size() >= 4) return out;
        }
        List<Piece> out = new ArrayList<>();
        List<String> stems = textProcessor.queryTerms(topic);
        int perDoc = Math.max(1, Math.min(2, MAX_PASSAGES / Math.max(1, docs.size())));
        for (Document d : docs) {
            if (out.size() >= MAX_PASSAGES) break;
            if (!topic.isEmpty()) {
                String text = contents.findById(d.getId()).map(DocumentContent::getContent).orElse("");
                for (EvidenceRetriever.Evidence e : evidence.find(d.getId(), text, topic, stems, perDoc)) {
                    if (e.score() > 0) out.add(new Piece(d, e.page(), trim(e.text())));
                }
            } else {
                List<Object[]> pages = jdbc.query("""
                        SELECT page_number, content FROM document_pages WHERE document_id = ? AND length(content) > 400
                        ORDER BY page_number""", (rs, i) -> new Object[]{rs.getInt(1), rs.getString(2)}, d.getId());
                for (int k = 0; k < perDoc && k < pages.size(); k++) {
                    Object[] p = pages.get((int) ((k + 0.5) * pages.size() / Math.min(perDoc, pages.size())));
                    out.add(new Piece(d, (Integer) p[0], trim((String) p[1])));
                }
                if (pages.isEmpty()) {
                    String text = contents.findById(d.getId()).map(DocumentContent::getContent).orElse("");
                    if (text.length() > 200) out.add(new Piece(d, null, trim(text.substring(0, Math.min(text.length(), 1200)))));
                }
            }
        }
        return out;
    }

    /** Same concept named a little differently: "overriding" ~ "method overriding" (stem sets overlap). */
    static boolean similar(String keyA, String keyB) {
        if (keyA.equals(keyB)) return true;
        Set<String> a = new HashSet<>(List.of(keyA.split(" ")));
        Set<String> b = new HashSet<>(List.of(keyB.split(" ")));
        Set<String> both = new HashSet<>(a);
        both.retainAll(b);
        if (both.isEmpty()) return false;
        if (a.containsAll(b) || b.containsAll(a)) return true;
        Set<String> union = new HashSet<>(a);
        union.addAll(b);
        return both.size() * 2 >= union.size();
    }

    private String key(String concept) {
        return String.join(" ", new TreeSet<>(textProcessor.queryTerms(concept)));
    }

    private static String concept(String s) {
        String t = s.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N} -]", " ").replaceAll("\\s+", " ").strip();
        return t.length() > 60 ? t.substring(0, 60) : t;
    }

    private static String trim(String s) {
        String t = s.replaceAll("[ \\t]+", " ").strip();
        return t.length() > 1100 ? t.substring(0, 1100) + " …" : t;
    }

    private static String clip(String s, int max) {
        String t = s.replaceAll("\\s+", " ").strip();
        return t.length() > max ? t.substring(0, max) + "…" : t;
    }

    private static String capital(String s) {
        return s.isEmpty() ? s : Character.toUpperCase(s.charAt(0)) + s.substring(1);
    }
}
