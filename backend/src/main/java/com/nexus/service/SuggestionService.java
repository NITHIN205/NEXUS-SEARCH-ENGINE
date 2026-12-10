package com.nexus.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.nexus.ai.AiException;
import com.nexus.ai.LlmService;
import com.nexus.ai.Passage;
import com.nexus.ai.PassageSelector;
import com.nexus.dto.SuggestDtos.PredictResponse;
import com.nexus.dto.SuggestDtos.RelatedResponse;
import com.nexus.entity.Document;
import com.nexus.entity.DocumentContent;
import com.nexus.entity.DocumentStatus;
import com.nexus.exception.InvalidRequestException;
import com.nexus.indexing.IndexService;
import com.nexus.indexing.TextProcessor;
import com.nexus.repository.DocumentContentRepository;
import com.nexus.repository.DocumentRepository;
import com.nexus.search.ConsistentSearcher;
import com.nexus.search.RankingAlgorithm;
import com.nexus.search.ScoredDocument;
import org.springframework.http.HttpStatus;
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
import java.util.Set;

/**
 * AI search suggestions grounded in the indexed corpus: query predictions while typing, related questions
 * and alternative search terms for a query. Results are cached per index version to save AI quota.
 */
@Service
public class SuggestionService {

    private static final int CACHE_SIZE = 300;

    private static final String PREDICT_SYSTEM = """
            You are the autocomplete of NEXUS, a search engine over a user's own documents.
            Given what the user has typed so far, predict up to 4 complete search queries they most likely want.
            Rules:
            - Each prediction must start with or naturally continue the typed text, fixing obvious typos.
            - Prefer topics that appear in the provided document titles and vocabulary.
            - Mix short keyword queries and natural questions. Keep each under 80 characters.
            Reply with JSON only: {"predictions": ["...", "..."]}
            """;

    private static final String RELATED_SYSTEM = """
            You help users of NEXUS, a search engine over their own documents, explore further.
            Given a search query and excerpts from the best-matching documents:
            - relatedQuestions: 4 natural follow-up questions the excerpts can answer (not the same as the query).
            - alternativeTerms: up to 5 alternative or more precise search terms/synonyms that appear in, or
              fit, the excerpts (1-4 words each).
            - didYouMean: a corrected query if the query has an obvious spelling mistake, otherwise null.
            Reply with JSON only: {"relatedQuestions": [], "alternativeTerms": [], "didYouMean": null}
            """;

    private final LlmService llm;
    private final WordCompletionService words;
    private final ConsistentSearcher searcher;
    private final IndexService indexService;
    private final TextProcessor textProcessor;
    private final PassageSelector passageSelector;
    private final DocumentRepository documentRepository;
    @org.springframework.beans.factory.annotation.Autowired
    private com.nexus.vault.DocumentScopes scopes;
    private final DocumentContentRepository contentRepository;

    private final Map<String, Object> cache = Collections.synchronizedMap(new LinkedHashMap<>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Object> eldest) {
            return size() > CACHE_SIZE;
        }
    });

    public SuggestionService(LlmService llm, WordCompletionService words, ConsistentSearcher searcher,
                             IndexService indexService, TextProcessor textProcessor, PassageSelector passageSelector,
                             DocumentRepository documentRepository, DocumentContentRepository contentRepository) {
        this.llm = llm;
        this.words = words;
        this.searcher = searcher;
        this.indexService = indexService;
        this.textProcessor = textProcessor;
        this.passageSelector = passageSelector;
        this.documentRepository = documentRepository;
        this.contentRepository = contentRepository;
    }

    public PredictResponse predict(String rawQuery) {
        String query = clean(rawQuery);
        if (query.length() < 3) {
            return new PredictResponse(query, List.of(), null);
        }
        requireAi();
        String key = "p|" + com.nexus.vault.Scope.current().sqlWorkspace() + "|" + version() + "|" + query.toLowerCase(Locale.ROOT);
        Object cached = cache.get(key);
        if (cached instanceof PredictResponse r) {
            return r;
        }
        com.nexus.vault.Scope scope = com.nexus.vault.Scope.current();
        List<String> titles = documentRepository.findByStatus(DocumentStatus.INDEXED).stream()
                .filter(scope::matches).map(Document::getTitle).limit(40).toList();
        String prompt = "Document titles: " + String.join("; ", titles)
                + "\nFrequent words: " + String.join(", ", words.topWords(60))
                + "\nCompletions of the last word found in the documents: " + String.join("; ", words.complete(query, 6))
                + "\nTyped so far: \"" + query + "\"";
        JsonNode json = llm.generateJson(PREDICT_SYSTEM, prompt, 0.3);
        List<String> predictions = strings(json.path("predictions"), 4, query);
        PredictResponse response = new PredictResponse(query, predictions, llm.model());
        cache.put(key, response);
        return response;
    }

    public RelatedResponse related(String rawQuery) {
        String query = clean(rawQuery);
        if (query.isEmpty()) {
            throw new InvalidRequestException("Query must not be empty.");
        }
        requireAi();
        String key = "r|" + com.nexus.vault.Scope.current().sqlWorkspace() + "|" + version() + "|" + query.toLowerCase(Locale.ROOT);
        Object cached = cache.get(key);
        if (cached instanceof RelatedResponse r) {
            return r;
        }
        String excerpts = excerpts(query);
        String prompt = (excerpts.isBlank()
                ? "No document matched the query. Frequent words in the documents: " + String.join(", ", words.topWords(80))
                : "Excerpts:\n" + excerpts)
                + "\n\nSearch query: \"" + query + "\"";
        JsonNode json = llm.generateJson(RELATED_SYSTEM, prompt, 0.4);
        List<String> related = strings(json.path("relatedQuestions"), 4, query);
        List<String> terms = strings(json.path("alternativeTerms"), 5, query);
        String didYouMean = json.path("didYouMean").isTextual() ? json.path("didYouMean").asText().strip() : null;
        if (didYouMean != null && (didYouMean.isBlank() || didYouMean.equalsIgnoreCase(query) || didYouMean.length() > 200)) {
            didYouMean = null;
        }
        RelatedResponse response = new RelatedResponse(query, related, terms, didYouMean, llm.model());
        cache.put(key, response);
        return response;
    }

    private String excerpts(String query) {
        if (indexService.index().documentCount() == 0) {
            return "";
        }
        Map<Long, Document> documents = new HashMap<>();
        ConsistentSearcher.Result result = searcher.search(query, RankingAlgorithm.BM25, 3, scopes.allowedNow(), candidates -> {
            Set<Long> live = new HashSet<>();
            for (Document d : documentRepository.findAllById(candidates)) {
                if (d.getStatus() == DocumentStatus.INDEXED) {
                    documents.put(d.getId(), d);
                    live.add(d.getId());
                }
            }
            return live;
        });
        List<Long> ids = result.outcome().results().stream().map(ScoredDocument::documentId).toList();
        Map<Long, String> contents = new HashMap<>();
        for (DocumentContent c : contentRepository.findAllById(ids)) {
            contents.put(c.getDocumentId(), c.getContent());
        }
        List<String> terms = textProcessor.queryTerms(query);
        StringBuilder sb = new StringBuilder();
        for (Long id : ids) {
            Document d = documents.get(id);
            if (d == null) {
                continue;
            }
            for (Passage p : passageSelector.select(contents.getOrDefault(id, ""), terms, 1)) {
                String text = p.text().length() > 1200 ? p.text().substring(0, 1200) + " …" : p.text();
                sb.append("[").append(d.getTitle()).append("] ").append(text).append("\n\n");
            }
        }
        return sb.toString();
    }

    private void requireAi() {
        if (com.nexus.vault.Scope.current().privateMode()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "PRIVATE_MODE",
                    "Private mode is on: AI suggestions are off so nothing leaves NEXUS.");
        }
        if (!llm.isConfigured()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED",
                    "NEXUS AI is not configured: add GROQ_API_KEY or GEMINI_API_KEY on the backend.");
        }
    }

    private long version() {
        return indexService.index().documentCount() * 1_000_003L + indexService.index().totalTokens();
    }

    private static String clean(String query) {
        String q = query == null ? "" : query.replaceAll("\\s+", " ").strip();
        if (q.length() > 300) {
            throw new InvalidRequestException("Query must be at most 300 characters.");
        }
        return q;
    }

    /** Distinct, trimmed, short strings that differ from the query. */
    private static List<String> strings(JsonNode array, int limit, String query) {
        Set<String> seen = new LinkedHashSet<>();
        List<String> out = new ArrayList<>();
        if (array.isArray()) {
            for (JsonNode n : array) {
                String s = n.asText("").replaceAll("\\s+", " ").strip();
                String k = s.toLowerCase(Locale.ROOT);
                if (s.isEmpty() || s.length() > 160 || k.equals(query.toLowerCase(Locale.ROOT)) || !seen.add(k)) {
                    continue;
                }
                out.add(s);
                if (out.size() >= limit) {
                    break;
                }
            }
        }
        return out;
    }
}
