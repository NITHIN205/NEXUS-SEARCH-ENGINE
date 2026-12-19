package com.nexus.chat;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nexus.ai.AiException;
import com.nexus.ai.EvidenceRetriever;
import com.nexus.ai.GroqClient;
import com.nexus.ai.LlmService;
import com.nexus.dto.SearchRequest;
import com.nexus.dto.SearchResponse;
import com.nexus.dto.SearchResultDto;
import com.nexus.entity.Document;
import com.nexus.entity.DocumentContent;
import com.nexus.entity.DocumentStatus;
import com.nexus.exception.InvalidRequestException;
import com.nexus.indexing.TextProcessor;
import com.nexus.repository.DocumentContentRepository;
import com.nexus.repository.DocumentRepository;
import com.nexus.service.SearchService;
import com.nexus.vault.Scope;
import com.nexus.web.WebSearchService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The conversational answer engine. For each message it:
 * 1. understands the question in the context of the conversation (query planner),
 * 2. decides whether it needs the user's documents, the web, both, or only general knowledge,
 * 3. retrieves evidence (document pages with page numbers; web pages NEXUS actually read),
 * 4. streams an answer that cites every researched claim, and
 * 5. checks the citations and records which kind of source the answer rests on.
 */
@Service
public class ChatService {

    private static final Logger log = LoggerFactory.getLogger(ChatService.class);
    private static final Pattern CITE = Pattern.compile("\\[([DW])(\\d{1,2})]");
    private static final Pattern CLIENT_ID = Pattern.compile("[A-Za-z0-9-]{16,64}");
    private static final int MAX_MESSAGE = 6000;
    private static final int HISTORY_TURNS = 10;
    private static final int PER_OWNER = 30;
    private static final long WINDOW_MS = 10 * 60_000L;
    private static final Pattern RECENT = Pattern.compile(
            "(?i)\\b(latest|newest|recent(ly)?|current(ly)?|today|tonight|yesterday|this (week|month|year)|now|news|update[sd]?|"
                    + "202[4-9]|price|stock|weather|score|released?|announce[sd]?|who is the|who won|trending)\\b");
    private static final Pattern MY_DOCS = Pattern.compile(
            "(?i)\\b(my|our|uploaded|these|this|the) (own )?(notes?|documents?|docs|pdfs?|files?|slides?|syllabus|material|uploads?)\\b"
                    + "|\\b(documents?|notes|pdfs?|files?|slides)\\b[^.?!]{0,25}\\b(i|we) (have )?(uploaded|added|gave)\\b"
                    + "|\\buploaded\\b|\\bpdf\\b|\\bpage\\b|\\bin my\\b|\\bnotes\\b");
    /** Phrases that ask for web research without meaning "recent news". */
    private static final Pattern WEB_PHRASE = Pattern.compile("(?i)\\b(current|latest|recent) (web|online|internet)( research| search| sources)?\\b");
    private static final Set<String> DOC_INTENTS = Set.of("summarize_docs", "find_in_docs", "analyze_docs");

    public record ChatRequest(String conversationId, String message, String mode, Boolean regenerate) {
    }

    /** A numbered source shown under an answer: D# = a page of an uploaded document, W# = a web page. */
    public record ChatSource(String id, String kind, String title, String url, String site, Long documentId,
                             String filename, Integer page, String passage, String published, boolean snippetOnly) {
    }

    public record Plan(String standalone, boolean useDocs, boolean useWeb, List<String> webQueries,
                       List<String> docQueries, List<String> subtasks, String intent) {
    }

    /** Receives the progress of one answer (status lines, sources, text pieces). */
    public interface Sink {
        void meta(String conversationId, String title);

        void status(String text);

        void plan(Plan plan);

        void sources(List<ChatSource> sources);

        void delta(String text);

        void done(Map<String, Object> result);

        boolean cancelled();
    }

    private final ChatStore store;
    private final LlmService llm;
    private final SearchService search;
    private final DocumentRepository documents;
    private final DocumentContentRepository contents;
    private final EvidenceRetriever evidence;
    private final TextProcessor textProcessor;
    private final WebSearchService web;
    private final com.nexus.web.LiveNews liveNews;
    private final ObjectMapper mapper;
    private final Map<String, Deque<Long>> recent = Collections.synchronizedMap(new LinkedHashMap<>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Deque<Long>> eldest) {
            return size() > 5000;
        }
    });

    public ChatService(ChatStore store, LlmService llm, SearchService search, DocumentRepository documents,
                       DocumentContentRepository contents, EvidenceRetriever evidence, TextProcessor textProcessor,
                       WebSearchService web, ObjectMapper mapper, com.nexus.web.LiveNews liveNews) {
        this.liveNews = liveNews;
        this.store = store;
        this.llm = llm;
        this.search = search;
        this.documents = documents;
        this.contents = contents;
        this.evidence = evidence;
        this.textProcessor = textProcessor;
        this.web = web;
        this.mapper = mapper;
    }

    // ------------------------------------------------------------------ ownership & checks

    /** "u:<id>" when signed in, otherwise "c:<random browser id>". */
    public static String ownerKey(Scope scope, String clientId) {
        if (scope.userId() != null) return "u:" + scope.userId();
        if (clientId == null || !CLIENT_ID.matcher(clientId).matches()) {
            throw new InvalidRequestException("Missing browser id (X-Nexus-Client). Refresh the page and try again.");
        }
        return "c:" + clientId;
    }

    /** Fast checks done before the stream opens, so problems come back as normal error messages. */
    public void precheck(ChatRequest r, String owner, String ip) {
        if (Scope.current().privateMode()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "PRIVATE_MODE",
                    "The AI chat sends your question to the AI service. Turn off private mode to use it.");
        }
        if (!llm.isConfigured()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED", "NEXUS AI is not configured on the server.");
        }
        boolean regen = Boolean.TRUE.equals(r.regenerate());
        if (!regen && (r.message() == null || r.message().isBlank())) throw new InvalidRequestException("Type a question first.");
        if (r.message() != null && r.message().length() > MAX_MESSAGE) {
            throw new InvalidRequestException("That message is too long (max " + MAX_MESSAGE + " characters).");
        }
        if (regen && r.conversationId() == null) throw new InvalidRequestException("Nothing to regenerate yet.");
        limit("o:" + owner, PER_OWNER);
        limit("i:" + (ip == null ? "?" : ip), PER_OWNER * 2);
    }

    private void limit(String key, int max) {
        long now = System.currentTimeMillis();
        Deque<Long> q = recent.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (q) {
            while (!q.isEmpty() && now - q.peekFirst() > WINDOW_MS) q.pollFirst();
            if (q.size() >= max) {
                throw new AiException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED",
                        "You've sent a lot of messages in the last few minutes. Wait a little and try again.");
            }
            q.addLast(now);
        }
    }

    // ------------------------------------------------------------------ the answer pipeline

    public void answer(ChatRequest r, String owner, Sink sink) {
        boolean regen = Boolean.TRUE.equals(r.regenerate());
        ChatStore.Conversation conv;
        String question;
        List<ChatStore.Message> before;
        if (r.conversationId() == null || r.conversationId().isBlank()) {
            question = r.message().strip();
            conv = store.create(owner, title(question));
            before = List.of();
            store.addMessage(conv.id(), "user", question, null, null);
        } else {
            UUID id;
            try {
                id = UUID.fromString(r.conversationId());
            } catch (IllegalArgumentException e) {
                throw new InvalidRequestException("Unknown conversation.");
            }
            conv = store.find(id, owner).orElseThrow(() -> new InvalidRequestException("That conversation was not found."));
            List<ChatStore.Message> all = store.messages(conv.id());
            if (regen) {
                int lastUser = -1;
                for (int i = all.size() - 1; i >= 0; i--) {
                    if ("user".equals(all.get(i).role())) {
                        lastUser = i;
                        break;
                    }
                }
                if (lastUser < 0) throw new InvalidRequestException("Nothing to regenerate yet.");
                question = all.get(lastUser).content();
                store.deleteAfter(conv.id(), all.get(lastUser).id());
                before = all.subList(0, lastUser);
            } else {
                question = r.message().strip();
                before = all;
                store.addMessage(conv.id(), "user", question, null, null);
            }
        }
        sink.meta(conv.id().toString(), conv.title());
        String mode = normalizeMode(r.mode());
        List<ChatStore.Message> history = before.size() > HISTORY_TURNS ? before.subList(before.size() - HISTORY_TURNS, before.size()) : before;

        List<Document> library = documents.findByStatus(DocumentStatus.INDEXED).stream().filter(Scope.current()::matches).toList();

        // 1. Understand the question.
        sink.status("Understanding your question…");
        Plan plan = plan(question, history, library, mode);
        sink.plan(plan);

        // 2–3. Retrieve evidence.
        List<ChatSource> sources = new ArrayList<>();
        boolean docsSearched = false;
        if (plan.useDocs() && !library.isEmpty() && !sink.cancelled()) {
            docsSearched = true;
            sink.status("Searching your " + library.size() + " documents…");
            sources.addAll(documentSources(plan, library, DOC_INTENTS.contains(plan.intent())));
            sink.status(sources.isEmpty() ? "Your documents don't seem to cover this." : "Found " + sources.size() + " relevant page(s) in your documents.");
        }
        boolean webSearched = false;
        if (plan.useWeb() && !sink.cancelled()) {
            webSearched = true;
            sink.status("Searching the web: " + String.join(" · ", plan.webQueries().stream().map(WebSearchService::searchQuery).distinct().toList()));
            boolean news = "current_events".equals(plan.intent()) || isRecent(question);
            List<WebSearchService.WebSource> found = web.research(plan.webQueries(), plan.standalone(), 6, news, sink::status);
            int n = 1;
            for (WebSearchService.WebSource w : found) {
                sources.add(new ChatSource("W" + n++, "web", w.title().isBlank() ? w.site() : w.title(), w.url(), w.site(),
                        null, null, null, w.passage(), w.published(), w.snippetOnly()));
            }
            sink.status(found.isEmpty() ? "The web search didn't return usable pages." : "Read " + found.size() + " web source(s).");
        }
        // Live scores and today's headlines: web pages rarely contain them as text, so they come from the
        // live feeds for every mode except "my documents only" (nothing about the user is sent).
        if (!"docs".equals(mode) && !Scope.current().privateMode() && !sink.cancelled()) {
            List<com.nexus.web.LiveNews.LiveSource> live = List.of();
            try {
                live = liveNews.forQuestion(question);
            } catch (RuntimeException e) {
                // feeds unavailable: answer without them
            }
            if (!live.isEmpty()) {
                sink.status("Checked live scores and headlines.");
                int n = (int) sources.stream().filter(s -> s.kind().equals("web")).count() + 1;
                List<ChatSource> withLive = new ArrayList<>();
                for (com.nexus.web.LiveNews.LiveSource l : live) {
                    withLive.add(new ChatSource("W" + n++, "web", l.title(), l.url(), l.site(), null, null, null, l.passage(), l.published(), false));
                }
                sources.addAll(0, withLive);
                webSearched = true;
            }
        }
        sink.sources(sources);

        // 4. Write the answer.
        sink.status("Writing the answer…");
        List<GroqClient.ChatTurn> turns = new ArrayList<>();
        turns.add(new GroqClient.ChatTurn("system", system(library.size())));
        for (ChatStore.Message m : history) {
            String content = m.content().length() > 2500 ? m.content().substring(0, 2500) + " …" : m.content();
            turns.add(new GroqClient.ChatTurn("assistant".equals(m.role()) ? "assistant" : "user", content));
        }
        turns.add(new GroqClient.ChatTurn("user", userTurn(question, plan, sources, docsSearched, webSearched, library.size())));
        StringBuilder text = new StringBuilder();
        BooleanSupplier cancelled = sink::cancelled;
        // Maths and number puzzles: think longer and answer more deterministically, so the working is right first time.
        boolean maths = "math".equals(plan.intent()) || question.replaceAll("[^0-9]", "").length() >= 8;
        com.nexus.ai.GeminiClient.Generation g = llm.streamChat(turns, maths ? 0.1 : 0.3, 4096, maths ? "medium" : "low", d -> {
            text.append(d);
            sink.delta(d);
        }, cancelled);

        // 5. Check citations, label the answer, save it.
        Checked checked = checkCitations(g.text(), sources);
        List<String> basis = new ArrayList<>();
        if (checked.cited().stream().anyMatch(c -> c.startsWith("D"))) basis.add("documents");
        if (checked.cited().stream().anyMatch(c -> c.startsWith("W"))) basis.add("web");
        if (basis.isEmpty() || uncitedShare(checked.text()) > 0.5) basis.add("general");
        Map<String, Object> meta = new LinkedHashMap<>();
        meta.put("basis", basis);
        meta.put("cited", checked.cited());
        meta.put("removedCitations", checked.removed());
        meta.put("docsSearched", docsSearched);
        meta.put("docsUsed", checked.cited().stream().anyMatch(c -> c.startsWith("D")));
        meta.put("webSearched", webSearched);
        meta.put("mode", mode);
        meta.put("model", llm.model());
        meta.put("stopped", sink.cancelled());
        meta.put("plan", Map.of("intent", plan.intent(), "webQueries", plan.webQueries(), "docQueries", plan.docQueries(),
                "subtasks", plan.subtasks()));
        long messageId = store.addMessage(conv.id(), "assistant", checked.text(), json(sources), json(meta));
        Map<String, Object> done = new LinkedHashMap<>(meta);
        done.put("messageId", messageId);
        done.put("content", checked.text());
        sink.done(done);
    }

    // ------------------------------------------------------------------ planning

    private static final String PLANNER = """
            You are the query planner of NEXUS, an AI search and answer engine. Decide how to answer the user's
            latest message. Return ONLY JSON:
            {"standalone":"the question rewritten to be self-contained (resolve 'it', 'that', follow-ups) — same language",
             "intent":"one of: explain, compare, howto, code, math, facts, current_events, summarize_docs, find_in_docs, analyze_docs, chat",
             "use_documents":true|false,
             "use_web":true|false,
             "web_queries":["1-3 short web search queries"],
             "doc_queries":["1-3 short queries for the user's documents, in textbook vocabulary"],
             "subtasks":["for complex multi-part questions: the parts to cover, otherwise empty"]}
            use_web = true when the answer depends on recent or changing facts (news, latest, current, prices, versions,
            people's current roles, events after 2024), when the user asks to search/research/cite, or for niche facts
            you may not know reliably. use_web = false for timeless knowledge, explanations, math, writing code, chit-chat.
            use_documents = true when the user mentions their notes/documents/PDFs/uploads, or the topic clearly matches
            the user's document titles listed below. Both can be true.
            """;

    /** Greetings and small talk: answered straight away, no planning or searching. */
    private static final Pattern CHIT_CHAT = Pattern.compile(
            "(?i)^\\s*(hi+|hey+|hello+|hii+|yo|hola|namaste|good (morning|afternoon|evening|night)|thanks?( you)?|thank u|thx|ok(ay)?|cool|nice|great|bye|how are you\\??|who are you\\??|what'?s up\\??)[\\s!.?]*$");

    Plan plan(String question, List<ChatStore.Message> history, List<Document> library, String mode) {
        // Fast path: "AI only" never searches, and small talk needs nothing; skip the planner's extra AI call.
        if ("general".equals(mode) || CHIT_CHAT.matcher(question).matches()) {
            String q = shorten(question, 120);
            return new Plan(question, false, false, List.of(q), List.of(q), List.of(), "general".equals(mode) ? "explain" : "chat");
        }
        StringBuilder p = new StringBuilder();
        p.append("Today: ").append(today()).append('\n');
        p.append("User's documents (").append(library.size()).append("): ");
        int shown = 0;
        for (Document d : library) {
            if (shown++ >= 40) {
                p.append(" …");
                break;
            }
            p.append(d.getTitle()).append("; ");
        }
        if (library.isEmpty()) p.append("none");
        p.append("\n\nConversation so far:\n");
        int start = Math.max(0, history.size() - 6);
        for (ChatStore.Message m : history.subList(start, history.size())) {
            String c = m.content().length() > 400 ? m.content().substring(0, 400) + "…" : m.content();
            p.append(m.role()).append(": ").append(c.replace('\n', ' ')).append('\n');
        }
        p.append("\nLatest message: ").append(question);
        Plan plan;
        try {
            JsonNode j = llm.generateJson(PLANNER, p.toString(), 0.1);
            String standalone = j.path("standalone").asText("").strip();
            plan = new Plan(standalone.isEmpty() ? question : standalone,
                    j.path("use_documents").asBoolean(false), j.path("use_web").asBoolean(false),
                    strings(j.path("web_queries"), 3), strings(j.path("doc_queries"), 3), strings(j.path("subtasks"), 6),
                    j.path("intent").asText("explain"));
        } catch (RuntimeException e) {
            log.warn("Query planner failed, using rules: {}", e.getMessage());
            plan = new Plan(question, MY_DOCS.matcher(question).find() || matchesTitles(question, library),
                    isRecent(question), List.of(), List.of(), List.of(), "explain");
        }
        // Safety nets the model sometimes misses.
        boolean recent = isRecent(question);
        boolean docs = plan.useDocs() || MY_DOCS.matcher(question).find() || DOC_INTENTS.contains(plan.intent());
        boolean webNeeded = plan.useWeb() || recent && !MY_DOCS.matcher(question).find();
        switch (mode) {
            case "web" -> {
                webNeeded = true;
                docs = false;
            }
            case "docs" -> {
                docs = true;
                webNeeded = false;
            }
            case "general" -> {
                docs = false;
                webNeeded = false;
            }
            case "all" -> {
                docs = true;
                webNeeded = true;
            }
            default -> {
                // auto
            }
        }
        if (library.isEmpty()) docs = false;
        List<String> wq = plan.webQueries().isEmpty() ? List.of(shorten(plan.standalone(), 120)) : plan.webQueries();
        if (webNeeded && recent) {
            String year = String.valueOf(LocalDate.now(ZoneOffset.UTC).getYear());
            List<String> dated = new ArrayList<>();
            for (String q : wq) dated.add(q.contains(year) || q.matches(".*\\b20\\d\\d\\b.*") ? q : q + " " + year);
            wq = dated;
        }
        List<String> dq = plan.docQueries().isEmpty() ? List.of(shorten(plan.standalone(), 120)) : plan.docQueries();
        return new Plan(plan.standalone(), docs, webNeeded, wq, dq, plan.subtasks(), plan.intent());
    }

    static boolean isRecent(String question) {
        return RECENT.matcher(WEB_PHRASE.matcher(question).replaceAll(" ")).find();
    }

    private boolean matchesTitles(String question, List<Document> library) {
        Set<String> q = new java.util.HashSet<>(textProcessor.queryTerms(question));
        for (Document d : library) {
            for (String t : textProcessor.queryTerms(d.getTitle())) if (t.length() > 3 && q.contains(t)) return true;
        }
        return false;
    }

    // ------------------------------------------------------------------ documents

    private List<ChatSource> documentSources(Plan plan, List<Document> library, boolean wide) {
        Map<Long, Document> byId = new HashMap<>();
        for (Document d : library) byId.put(d.getId(), d);
        record Found(long docId, EvidenceRetriever.Evidence e) {
        }
        List<Found> found = new ArrayList<>();
        Set<String> seen = new java.util.HashSet<>();
        Map<Long, String> textCache = new HashMap<>();
        boolean first = true;
        for (String q : plan.docQueries()) {
            SearchResponse res;
            try {
                res = search.searchQuietly(new SearchRequest(q, first ? "SEMANTIC" : "BM25", wide ? 8 : 5));
            } catch (RuntimeException e) {
                continue;
            }
            first = false;
            List<String> stems = new ArrayList<>(textProcessor.queryTerms(q));
            if (res.meaningTerms() != null) for (String t : res.meaningTerms()) stems.addAll(textProcessor.queryTerms(t));
            for (SearchResultDto r : res.results()) {
                if (!byId.containsKey(r.documentId())) continue;
                String text = textCache.computeIfAbsent(r.documentId(),
                        id -> contents.findById(id).map(DocumentContent::getContent).orElse(""));
                for (EvidenceRetriever.Evidence e : evidence.find(r.documentId(), text, q, stems, wide ? 2 : 2)) {
                    if (e.score() <= 0) continue;
                    String key = r.documentId() + ":" + e.page() + ":" + e.text().hashCode();
                    if (seen.add(key)) found.add(new Found(r.documentId(), e));
                }
            }
        }
        found.sort((a, b) -> Double.compare(b.e().score(), a.e().score()));
        if (wide) {
            // Cover as many different documents as possible: each document's best page first.
            List<Found> spread = new ArrayList<>();
            Set<Long> docsSeen = new java.util.HashSet<>();
            for (Found f : found) if (docsSeen.add(f.docId())) spread.add(f);
            for (Found f : found) if (!spread.contains(f)) spread.add(f);
            found = spread;
        }
        List<ChatSource> out = new ArrayList<>();
        int n = 1;
        for (Found f : found) {
            if (out.size() >= (wide ? 9 : 7)) break;
            Document d = byId.get(f.docId());
            String passage = f.e().text().replaceAll("\\s+", " ").strip();
            if (passage.length() > 900) passage = passage.substring(0, 900) + "…";
            out.add(new ChatSource("D" + n++, "document", d.getTitle(), null, null, d.getId(), d.getOriginalFilename(),
                    f.e().page(), passage, null, false));
        }
        return out;
    }

    // ------------------------------------------------------------------ prompts

    private String system(int documentCount) {
        return """
                You are NEXUS AI, an expert assistant and research engine (like a careful mix of a great teacher and a
                search engine). Today is %s. The user has %d uploaded document(s) in NEXUS.

                How to answer:
                - Answer the user's latest message, using the conversation for context. Any topic is fine.
                - Accuracy matters more than length. Never invent facts, numbers, quotes, sources, URLs or document content.
                - Sources may be given with the message: [D#] = a page of the user's uploaded documents, [W#] = a web page
                  NEXUS just searched and read. When a sentence uses a source, end it with its marker in plain square
                  brackets, exactly like [W2] or [D1][W3] (not 【】).
                  Use only markers that are listed. Never write URLs or a reference list yourself — the app shows the links.
                - What you say from your own general knowledge gets no marker.
                - NEXUS searches the user's documents for you and gives you the relevant pages as [D#] sources. Never say
                  you cannot see or open the user's files. If no [D#] sources were given although documents were
                  searched, say that their documents don't seem to cover the topic.
                - If the user's documents were searched but don't contain the answer, say so plainly (e.g. "Your uploaded
                  documents don't cover this"), then answer from web sources or general knowledge and say which.
                - If sources disagree, or something may be out of date or you are unsure, say so clearly.
                - Recent or current events (anything after 2024, "latest", "this year", news, prices, versions): state ONLY
                  what the web sources say, each with its [W#] marker and the date when known. Do not add recent events,
                  releases, numbers or names from memory — your training data may be outdated or wrong about them. If the
                  sources are thin, say so briefly instead of filling gaps. If no web sources were provided, say that your
                  knowledge may be out of date.
                - Explain hard ideas simply first, then go deeper when asked (e.g. "beginner to advanced").
                - Maths: step by step, show the working, state the final result clearly. Work it out correctly before
                  writing; never show a wrong calculation and then "correct" it. Check the result makes sense (a count
                  can't be negative or bigger than the total). For overlapping groups use inclusion–exclusion:
                  |A∪B∪C| = A + B + C − (A∩B) − (A∩C) − (B∩C) + (A∩B∩C).
                - Programming: complete, correct, runnable code in fenced blocks with a language tag (```java), then explain
                  it; if asked to explain every line, do so line by line.
                - Format in Markdown: a short direct answer first, then ## headings for longer answers, bullet lists,
                  tables for comparisons, **bold** for key terms. Write maths in LaTeX: $...$ inline, $$...$$ for display.
                """.formatted(today(), documentCount);
    }

    private String userTurn(String question, Plan plan, List<ChatSource> sources, boolean docsSearched, boolean webSearched, int docCount) {
        StringBuilder b = new StringBuilder(question);
        if (!plan.subtasks().isEmpty()) {
            b.append("\n\n(Plan: cover ").append(String.join("; ", plan.subtasks())).append(".)");
        }
        if (docsSearched || webSearched) {
            b.append("\n\n---\nResearch NEXUS did for this message:");
            if (docsSearched) {
                long d = sources.stream().filter(s -> s.kind().equals("document")).count();
                b.append("\n- Searched the user's ").append(docCount).append(" documents: ")
                        .append(d == 0 ? "NOTHING relevant was found — do not claim the documents cover this." : d + " relevant page(s).");
            }
            if (webSearched) {
                long w = sources.stream().filter(s -> s.kind().equals("web")).count();
                b.append("\n- Searched the web: ").append(w == 0 ? "no usable pages were found — answer from general knowledge and say so." : w + " page(s).");
            }
            if (!sources.isEmpty()) {
                b.append("\n\nSources:\n");
                for (ChatSource s : sources) {
                    b.append('[').append(s.id()).append("] ");
                    if (s.kind().equals("document")) {
                        b.append("Document \"").append(s.title()).append('"');
                        if (s.page() != null) b.append(", page ").append(s.page());
                    } else {
                        b.append(s.title()).append(" — ").append(s.site());
                        if (s.published() != null) b.append(" (published ").append(s.published()).append(')');
                        if (s.snippetOnly()) b.append(" (search-engine summary only)");
                    }
                    b.append('\n').append(s.passage()).append("\n\n");
                }
            }
        }
        return b.toString();
    }

    // ------------------------------------------------------------------ checking

    record Checked(String text, List<String> cited, int removed) {
    }

    /** Removes citation markers that point to no real source; lists the ones used. */
    private static final Pattern FULLWIDTH_CITE = Pattern.compile("【\\s*([DW]\\d{1,2})[^】]*】");
    private static final Pattern DAGGER_CITE = Pattern.compile("\\[([DW]\\d{1,2})†[^\\]]*]");
    private static final Pattern GROUPED_CITE = Pattern.compile("\\[([DW]\\d{1,2}(?:\\s*[,;]\\s*[DW]\\d{1,2})+)]");

    /** Turns the model's other citation styles (【D1】, [W2†L3], [D1, W2]) into the standard [D1][W2]. */
    static String normalizeCitations(String text) {
        String t = FULLWIDTH_CITE.matcher(text).replaceAll("[$1]");
        t = DAGGER_CITE.matcher(t).replaceAll("[$1]");
        Matcher g = GROUPED_CITE.matcher(t);
        StringBuilder b = new StringBuilder();
        while (g.find()) {
            StringBuilder rep = new StringBuilder();
            for (String id : g.group(1).split("\\s*[,;]\\s*")) rep.append('[').append(id.strip()).append(']');
            g.appendReplacement(b, Matcher.quoteReplacement(rep.toString()));
        }
        g.appendTail(b);
        return b.toString();
    }

    static Checked checkCitations(String rawText, List<ChatSource> sources) {
        String text = normalizeCitations(rawText);
        Set<String> valid = new java.util.HashSet<>();
        for (ChatSource s : sources) valid.add(s.id());
        Matcher m = CITE.matcher(text);
        StringBuilder out = new StringBuilder();
        Set<String> cited = new TreeSet<>((a, b) -> a.charAt(0) != b.charAt(0) ? Character.compare(a.charAt(0), b.charAt(0))
                : Integer.compare(Integer.parseInt(a.substring(1)), Integer.parseInt(b.substring(1))));
        int removed = 0;
        while (m.find()) {
            String id = m.group(1) + Integer.parseInt(m.group(2));
            if (valid.contains(id)) {
                cited.add(id);
                m.appendReplacement(out, Matcher.quoteReplacement("[" + id + "]"));
            } else {
                removed++;
                m.appendReplacement(out, "");
            }
        }
        m.appendTail(out);
        // Model-written URL lists or "Sources:" footers are dropped: the app shows the verified sources itself.
        String cleaned = out.toString().replaceAll("(?m)^\\s*【[^】]*】\\s*$", "").strip();
        return new Checked(cleaned, new ArrayList<>(cited), removed);
    }

    /** Share of substantial paragraphs (outside code) that carry no citation. */
    static double uncitedShare(String text) {
        String noCode = text.replaceAll("(?s)```.*?```", "");
        int total = 0, uncited = 0;
        for (String para : noCode.split("\\n\\s*\\n")) {
            if (para.strip().length() < 80) continue;
            total++;
            if (!CITE.matcher(para).find()) uncited++;
        }
        return total == 0 ? 1.0 : (double) uncited / total;
    }

    // ------------------------------------------------------------------ conversations API

    public List<Map<String, Object>> conversations(String owner) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (ChatStore.Conversation c : store.list(owner, 60)) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", c.id().toString());
            m.put("title", c.title());
            m.put("updatedAt", c.updatedAt().toString());
            m.put("messages", c.messages());
            out.add(m);
        }
        return out;
    }

    public Map<String, Object> conversation(String id, String owner) {
        ChatStore.Conversation c = store.find(parse(id), owner).orElseThrow(() -> new InvalidRequestException("That conversation was not found."));
        List<Map<String, Object>> msgs = new ArrayList<>();
        for (ChatStore.Message m : store.messages(c.id())) {
            Map<String, Object> x = new LinkedHashMap<>();
            x.put("id", m.id());
            x.put("role", m.role());
            x.put("content", m.content());
            x.put("sources", read(m.sources(), new TypeReference<List<Map<String, Object>>>() {
            }, List.of()));
            x.put("meta", read(m.meta(), new TypeReference<Map<String, Object>>() {
            }, Map.of()));
            x.put("createdAt", m.createdAt().toString());
            msgs.add(x);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", c.id().toString());
        out.put("title", c.title());
        out.put("messages", msgs);
        return out;
    }

    public void delete(String id, String owner) {
        if (!store.delete(parse(id), owner)) throw new InvalidRequestException("That conversation was not found.");
    }

    public void rename(String id, String owner, String title) {
        String t = title == null ? "" : title.replaceAll("\\s+", " ").strip();
        if (t.isEmpty()) throw new InvalidRequestException("Give the conversation a name.");
        store.rename(parse(id), owner, shorten(t, 120));
    }

    // ------------------------------------------------------------------ helpers

    private static UUID parse(String id) {
        try {
            return UUID.fromString(id);
        } catch (RuntimeException e) {
            throw new InvalidRequestException("Unknown conversation.");
        }
    }

    static String normalizeMode(String mode) {
        String m = mode == null ? "auto" : mode.strip().toLowerCase(Locale.ROOT);
        return switch (m) {
            case "web", "docs", "general", "all" -> m;
            default -> "auto";
        };
    }

    static String title(String question) {
        String t = question.replaceAll("\\s+", " ").strip();
        return t.length() > 70 ? t.substring(0, 67).strip() + "…" : t;
    }

    private static String shorten(String s, int max) {
        return s.length() > max ? s.substring(0, max) : s;
    }

    private static String today() {
        return LocalDate.now(ZoneOffset.UTC).format(DateTimeFormatter.ofPattern("d MMMM yyyy", Locale.ENGLISH));
    }

    private static List<String> strings(JsonNode arr, int max) {
        List<String> out = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (JsonNode n : arr) {
            String s = n.asText("").replaceAll("\\s+", " ").strip();
            if (s.length() > 150) s = s.substring(0, 150);
            if (!s.isEmpty() && seen.add(s.toLowerCase(Locale.ROOT))) out.add(s);
            if (out.size() >= max) break;
        }
        return out;
    }

    private String json(Object o) {
        try {
            return mapper.writeValueAsString(o);
        } catch (Exception e) {
            return null;
        }
    }

    private <T> T read(String s, TypeReference<T> type, T fallback) {
        if (s == null || s.isBlank()) return fallback;
        try {
            return mapper.readValue(s, type);
        } catch (Exception e) {
            return fallback;
        }
    }
}
