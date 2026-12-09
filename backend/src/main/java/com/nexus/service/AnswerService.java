package com.nexus.service;

import com.nexus.ai.GeminiClient;
import com.nexus.ai.LlmService;
import com.nexus.ai.Passage;
import com.nexus.ai.PassageSelector;
import com.nexus.config.NexusProperties;
import com.nexus.dto.AnswerRequest;
import com.nexus.dto.AnswerResponse;
import com.nexus.dto.AnswerSourceDto;
import com.nexus.dto.AnswerStatusDto;
import com.nexus.entity.Document;
import com.nexus.entity.DocumentContent;
import com.nexus.entity.DocumentStatus;
import com.nexus.exception.IndexingException;
import com.nexus.exception.InvalidRequestException;
import com.nexus.indexing.IndexService;
import com.nexus.indexing.IndexStatus;
import com.nexus.indexing.TextProcessor;
import com.nexus.repository.DocumentContentRepository;
import com.nexus.repository.DocumentRepository;
import com.nexus.search.ConsistentSearcher;
import com.nexus.search.RankingAlgorithm;
import com.nexus.search.ScoredDocument;
import com.nexus.search.SearchOutcome;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * NEXUS AI answer engine: retrieves the best passages with the existing inverted index (BM25 / TF-IDF),
 * then asks the language model to synthesise one answer that cites those passages as [n].
 * Search analytics are not recorded here, so asking a question does not double-count searches.
 */
@Service
public class AnswerService {

    private static final Logger log = LoggerFactory.getLogger(AnswerService.class);
    private static final Pattern CITATION = Pattern.compile("\\[(\\d{1,2}(?:\\s*[,;]\\s*\\d{1,2})*)]");
    static final String NOT_FOUND = "I couldn't find an answer to that in your indexed documents.";

    private static final String SYSTEM = """
            You are NEXUS AI, the answer engine of a document search system.
            Answer the user's question using ONLY the numbered sources provided.
            Rules:
            - Put a citation like [1] or [2][3] right after every sentence or claim that uses a source.
              Only cite source numbers that exist. Never invent sources, facts, page numbers or URLs.
            - Combine information from several sources into one coherent answer when they are relevant.
            - Be clear and well organised: start with a direct 1-2 sentence answer, then details.
              Use short paragraphs, and bullet lists or **bold** key terms where helpful (Markdown).
            - If the sources only partly answer the question, answer what they support and say what is missing.
            - If the sources do not contain the answer at all, reply exactly: "%s"
            - Reply in the same language as the question.
            """.formatted(NOT_FOUND);

    private final ConsistentSearcher searcher;
    private final IndexService indexService;
    private final TextProcessor textProcessor;
    private final PassageSelector passageSelector;
    private final DocumentRepository documentRepository;
    private final DocumentContentRepository contentRepository;
    private final LlmService llm;
    private final NexusProperties.Ai settings;

    public AnswerService(ConsistentSearcher searcher, IndexService indexService, TextProcessor textProcessor,
                         PassageSelector passageSelector, DocumentRepository documentRepository,
                         DocumentContentRepository contentRepository, LlmService llm,
                         NexusProperties properties) {
        this.searcher = searcher;
        this.indexService = indexService;
        this.textProcessor = textProcessor;
        this.passageSelector = passageSelector;
        this.documentRepository = documentRepository;
        this.contentRepository = contentRepository;
        this.llm = llm;
        this.settings = properties.getAi();
    }

    public AnswerStatusDto status() {
        return llm.isConfigured()
                ? new AnswerStatusDto(true, llm.model(), "NEXUS AI is ready.")
                : new AnswerStatusDto(false, null, "NEXUS AI is not configured: add GROQ_API_KEY or GEMINI_API_KEY on the backend.");
    }

    public AnswerResponse answer(AnswerRequest request) {
        String query = request.query() == null ? "" : request.query().strip();
        if (query.isEmpty()) {
            throw new InvalidRequestException("Question must not be empty.");
        }
        RankingAlgorithm algorithm;
        try {
            algorithm = RankingAlgorithm.fromString(request.algorithm());
        } catch (IllegalArgumentException e) {
            algorithm = RankingAlgorithm.BM25; // e.g. SEMANTIC / COMPARE in the UI: retrieve with BM25
        }
        int wanted = request.sources() == null ? settings.getMaxSources()
                : Math.min(request.sources(), Math.max(1, settings.getMaxSources()));
        boolean regenerate = Boolean.TRUE.equals(request.regenerate());

        IndexStatus status = indexService.status();
        if (status == IndexStatus.INITIALIZING) {
            throw new IndexingException(HttpStatus.SERVICE_UNAVAILABLE, "The index is still loading. Try again in a moment.");
        }

        List<AnswerRequest.Turn> history = recentHistory(request.history());
        String searchQuery = query;
        if (!history.isEmpty()) {
            if (!llm.isConfigured()) {
                throw new com.nexus.ai.AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED",
                        "NEXUS AI is not configured. Add GROQ_API_KEY or GEMINI_API_KEY to the backend environment.");
            }
            searchQuery = standaloneQuery(query, history);
        }

        long t0 = System.nanoTime();
        List<AnswerSourceDto> sources = retrieve(searchQuery, algorithm, wanted);
        double retrievalMs = ms(t0);

        if (sources.isEmpty()) {
            return new AnswerResponse(query,
                    indexService.index().documentCount() == 0
                            ? "There are no indexed documents yet. Upload documents on the Documents page, then ask again."
                            : "None of your indexed documents match this question. Try different keywords.",
                    false, List.of(), null, algorithm.label(), round(retrievalMs), 0, Instant.now(),
                    history.isEmpty() ? null : searchQuery);
        }

        long t1 = System.nanoTime();
        GeminiClient.Generation generation = llm.generate(SYSTEM, prompt(query, sources, history), regenerate ? 0.75 : 0.2);
        double generationMs = ms(t1);

        String answer = cleanCitations(normalizeCitationStyle(generation.text()), sources.size());
        Set<Integer> cited = citedIndexes(answer);
        boolean grounded = !cited.isEmpty() && !answer.startsWith(NOT_FOUND);
        List<AnswerSourceDto> marked = sources.stream()
                .map(s -> new AnswerSourceDto(s.index(), s.documentId(), s.title(), s.fileType(), s.score(),
                        s.passage(), cited.contains(s.index())))
                .toList();

        log.info("Answer '{}' [{}] from {} source(s), {} cited, model {} in {} ms", query, algorithm.label(),
                sources.size(), cited.size(), generation.model(), String.format("%.0f", generationMs));
        return new AnswerResponse(query, answer, grounded, marked, generation.model(), algorithm.label(),
                round(retrievalMs), round(generationMs), Instant.now(), history.isEmpty() ? null : searchQuery);
    }

    private List<AnswerSourceDto> retrieve(String query, RankingAlgorithm algorithm, int limit) {
        if (indexService.index().documentCount() == 0) {
            return List.of();
        }
        Map<Long, Document> documents = new HashMap<>();
        ConsistentSearcher.Result searched = searcher.search(query, algorithm, limit, candidates -> {
            Set<Long> live = new HashSet<>();
            for (Document d : documentRepository.findAllById(candidates)) {
                if (d.getStatus() == DocumentStatus.INDEXED) {
                    documents.put(d.getId(), d);
                    live.add(d.getId());
                }
            }
            return live;
        });
        SearchOutcome outcome = searched.outcome();
        List<Long> ids = outcome.results().stream().map(ScoredDocument::documentId).toList();
        Map<Long, String> contents = contentRepository.findAllById(ids).stream()
                .collect(Collectors.toMap(DocumentContent::getDocumentId, DocumentContent::getContent));
        List<String> terms = textProcessor.queryTerms(query);

        int perSourceBudget = Math.max(600, settings.getMaxContextChars() / Math.max(1, ids.size()));
        List<AnswerSourceDto> sources = new ArrayList<>();
        for (ScoredDocument scored : outcome.results()) {
            Document document = documents.get(scored.documentId());
            if (document == null) {
                continue;
            }
            List<Passage> passages = passageSelector.select(contents.getOrDefault(scored.documentId(), ""),
                    terms, Math.max(1, settings.getPassagesPerDocument()));
            if (passages.isEmpty()) {
                continue;
            }
            String passage = passages.stream().map(Passage::text).collect(Collectors.joining("\n…\n"));
            if (passage.length() > perSourceBudget) {
                passage = passage.substring(0, perSourceBudget).strip() + " …";
            }
            sources.add(new AnswerSourceDto(sources.size() + 1, document.getId(), document.getTitle(),
                    document.getFileType().name(), scored.score(), passage, false));
        }
        return sources;
    }

    private static final String CONDENSE = """
            Rewrite the user's latest follow-up question into one stand-alone search query that includes the
            topic from the conversation (resolve words like "it", "that", "them", "more", "example").
            Reply with the query only, no quotes, at most 20 words.
            """;

    private String standaloneQuery(String question, List<AnswerRequest.Turn> history) {
        StringBuilder sb = new StringBuilder("Conversation so far:\n");
        for (AnswerRequest.Turn t : history) {
            sb.append("User: ").append(t.question()).append("\nAssistant: ").append(shorten(t.answer(), 400)).append("\n");
        }
        sb.append("\nFollow-up question: ").append(question);
        try {
            String q = llm.generate(CONDENSE, sb.toString(), 0.0).text()
                    .replaceAll("[\"“”]", "").replaceAll("\\s+", " ").strip();
            return q.isBlank() || q.length() > 300 ? question : q;
        } catch (RuntimeException e) {
            // Fall back to the previous question plus the follow-up so retrieval still has the topic.
            return history.get(history.size() - 1).question() + " " + question;
        }
    }

    private static List<AnswerRequest.Turn> recentHistory(List<AnswerRequest.Turn> history) {
        if (history == null || history.isEmpty()) {
            return List.of();
        }
        List<AnswerRequest.Turn> valid = history.stream()
                .filter(t -> t != null && t.question() != null && !t.question().isBlank())
                .map(t -> new AnswerRequest.Turn(shorten(t.question(), 500), shorten(t.answer() == null ? "" : t.answer(), 1500)))
                .toList();
        return valid.size() > 4 ? valid.subList(valid.size() - 4, valid.size()) : valid;
    }

    /** Some models write citations as 【1†L1-L9】 or 【1】; turn those into the [1] form the UI expects. */
    static String normalizeCitationStyle(String text) {
        if (text == null) return "";
        return text.replaceAll("【\\s*(\\d{1,2})(?:\\s*†[^】]*)?】", "[$1]");
    }

    private static String shorten(String text, int max) {
        String t = text == null ? "" : text.strip();
        return t.length() > max ? t.substring(0, max) + " …" : t;
    }

    private static String prompt(String query, List<AnswerSourceDto> sources, List<AnswerRequest.Turn> history) {
        StringBuilder sb = new StringBuilder();
        if (!history.isEmpty()) {
            sb.append("Conversation so far (for context only; cite only the numbered sources below):\n");
            for (AnswerRequest.Turn t : history) {
                sb.append("User: ").append(t.question()).append("\nNEXUS AI: ").append(shorten(t.answer(), 700)).append("\n");
            }
            sb.append("\n");
        }
        sb.append("Sources:\n\n");
        for (AnswerSourceDto s : sources) {
            sb.append('[').append(s.index()).append("] ").append(s.title()).append(" (").append(s.fileType()).append(")\n")
                    .append(s.passage()).append("\n\n");
        }
        sb.append("Question: ").append(query).append("\n\nAnswer with citations:");
        return sb.toString();
    }

    /** Removes citation numbers that do not refer to a real source, and normalises "[1, 2]" to "[1][2]". */
    static String cleanCitations(String text, int sourceCount) {
        Matcher m = CITATION.matcher(text);
        StringBuilder out = new StringBuilder();
        while (m.find()) {
            StringBuilder replacement = new StringBuilder();
            for (String n : m.group(1).split("\\s*[,;]\\s*")) {
                int i = Integer.parseInt(n.trim());
                if (i >= 1 && i <= sourceCount) {
                    replacement.append('[').append(i).append(']');
                }
            }
            m.appendReplacement(out, Matcher.quoteReplacement(replacement.toString()));
        }
        m.appendTail(out);
        return out.toString().replaceAll("[ \\t]+\\n", "\n").strip();
    }

    static Set<Integer> citedIndexes(String text) {
        Set<Integer> cited = new LinkedHashSet<>();
        Matcher m = CITATION.matcher(text);
        while (m.find()) {
            for (String n : m.group(1).split("\\s*[,;]\\s*")) {
                cited.add(Integer.parseInt(n.trim()));
            }
        }
        return cited;
    }

    private static double ms(long start) {
        return (System.nanoTime() - start) / 1_000_000.0;
    }

    private static double round(double ms) {
        return Math.round(ms * 1000.0) / 1000.0;
    }
}
