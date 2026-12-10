package com.nexus.service;

import com.nexus.ai.SemanticExpander;
import com.nexus.config.NexusProperties;
import com.nexus.indexing.InvertedIndex;
import com.nexus.search.MeaningFusion;
import com.nexus.dto.SearchRequest;
import com.nexus.dto.SearchResponse;
import com.nexus.dto.SearchResultDto;
import com.nexus.entity.Document;
import com.nexus.entity.DocumentContent;
import com.nexus.entity.DocumentMetadata;
import com.nexus.entity.DocumentStatus;
import com.nexus.indexing.TextProcessor;
import com.nexus.exception.IndexingException;
import com.nexus.exception.InvalidRequestException;
import com.nexus.indexing.IndexService;
import com.nexus.indexing.IndexStatus;
import com.nexus.repository.DocumentContentRepository;
import com.nexus.repository.DocumentMetadataRepository;
import com.nexus.repository.DocumentRepository;
import com.nexus.search.RankingAlgorithm;
import com.nexus.search.ScoredDocument;
import com.nexus.search.ConsistentSearcher;
import com.nexus.search.SearchOutcome;
import com.nexus.search.SnippetGenerator;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;

/** Executes ranked searches and turns engine output into API results with real snippets. */
@Service
public class SearchService {

    private static final Logger log = LoggerFactory.getLogger(SearchService.class);
    private static final int DEFAULT_LIMIT = 10;

    private final ConsistentSearcher consistentSearcher;
    private final TextProcessor textProcessor;
    private final SnippetGenerator snippetGenerator;
    @org.springframework.beans.factory.annotation.Autowired
    private com.nexus.vault.AuditService audit;
    @org.springframework.beans.factory.annotation.Autowired
    private com.nexus.vault.DocumentScopes scopes;
    @org.springframework.beans.factory.annotation.Autowired
    private SemanticExpander expander;
    private final IndexService indexService;
    private final DocumentRepository documentRepository;
    private final DocumentContentRepository contentRepository;
    private final DocumentMetadataRepository metadataRepository;
    private final SearchAnalyticsService analytics;
    private final NexusProperties properties;

    public SearchService(ConsistentSearcher consistentSearcher, TextProcessor textProcessor,
                         SnippetGenerator snippetGenerator, IndexService indexService,
                         DocumentRepository documentRepository, DocumentContentRepository contentRepository,
                         DocumentMetadataRepository metadataRepository, SearchAnalyticsService analytics,
                         NexusProperties properties) {
        this.consistentSearcher = consistentSearcher;
        this.textProcessor = textProcessor;
        this.snippetGenerator = snippetGenerator;
        this.indexService = indexService;
        this.documentRepository = documentRepository;
        this.contentRepository = contentRepository;
        this.metadataRepository = metadataRepository;
        this.analytics = analytics;
        this.properties = properties;
    }

    public SearchResponse search(SearchRequest request) {
        return search(request, true);
    }

    /** Search used internally (e.g. by the research agent): same results, not written to the search history. */
    public SearchResponse searchQuietly(SearchRequest request) {
        return search(request, false);
    }

    private SearchResponse search(SearchRequest request, boolean record) {
        String query = request.query() == null ? "" : request.query().strip();
        if (query.isEmpty()) {
            throw new InvalidRequestException("Search query must not be empty.");
        }
        boolean meaning = isMeaningMode(request.algorithm());
        RankingAlgorithm algorithm;
        try {
            algorithm = meaning ? RankingAlgorithm.BM25 : RankingAlgorithm.fromString(request.algorithm());
        } catch (IllegalArgumentException e) {
            throw new InvalidRequestException("Unsupported algorithm '" + request.algorithm() + "'. Use BM25, TF-IDF or SEMANTIC.");
        }
        String label = meaning ? "SEMANTIC" : algorithm.label();
        int limit = request.limit() == null ? DEFAULT_LIMIT : request.limit();
        if (limit < 1 || limit > properties.getSearch().getMaxLimit()) {
            throw new InvalidRequestException("Limit must be between 1 and " + properties.getSearch().getMaxLimit() + ".");
        }
        long requestStart = System.nanoTime();
        IndexStatus status = indexService.status();
        if (status == IndexStatus.INITIALIZING) {
            throw new IndexingException(HttpStatus.SERVICE_UNAVAILABLE, "The index is still loading. Try again in a moment.");
        }
        if (status == IndexStatus.ERROR && indexService.index().documentCount() == 0) {
            throw new IndexingException(HttpStatus.SERVICE_UNAVAILABLE,
                    "The index is unavailable: " + indexService.lastError() + ". Try rebuilding it.");
        }

        if (indexService.index().documentCount() == 0) {
            // Empty index: nothing has been uploaded and indexed yet. Never fabricate results.
            double ms = (System.nanoTime() - requestStart) / 1_000_000.0;
            if (record) recordAnalytics(query, algorithm, 0, ms);
            return new SearchResponse(query, label, 0, 0, round(ms), 0.0,
                    textProcessor.queryTerms(query), 0, List.of(), List.of(), null);
        }

        long start = System.nanoTime();
        // Only documents that exist in PostgreSQL with status INDEXED may be returned; anything the
        // database does not confirm is evicted from the in-memory index (see ConsistentSearcher).
        Map<Long, Document> documents = new HashMap<>();
        com.nexus.vault.Scope scope = com.nexus.vault.Scope.current();
        java.util.function.Function<java.util.Collection<Long>, Set<Long>> liveCheck = candidates -> {
            Set<Long> live = new HashSet<>();
            for (Document d : documentRepository.findAllById(candidates)) {
                if (d.getStatus() == DocumentStatus.INDEXED) {
                    documents.put(d.getId(), d);
                    live.add(d.getId());
                }
            }
            return live;
        };
        ConsistentSearcher.Result searched = consistentSearcher.search(query, algorithm, limit, scopes.allowed(scope), liveCheck);
        if (!searched.evicted().isEmpty()) {
            log.warn("Evicted {} stale document(s) from the in-memory index (not INDEXED in the database): {}",
                    searched.evicted().size(), searched.evicted());
        }
        SearchOutcome outcome = searched.outcome();
        SemanticExpander.Expansion expansion = SemanticExpander.Expansion.NONE;
        if (meaning) {
            expansion = expander.aiExpand(query);
            if (expansion.terms().isEmpty() && !outcome.results().isEmpty()) {
                double best = outcome.results().get(0).score();
                List<Long> top = outcome.results().stream().filter(r -> r.score() >= best * 0.5).limit(2)
                        .map(ScoredDocument::documentId).toList();
                Map<Long, String> topText = loadContents(top, documents);
                InvertedIndex idx = indexService.index();
                expansion = expander.feedbackExpand(query, new ArrayList<>(topText.values()),
                        idx::documentFrequency, Math.max(1, idx.documentCount()));
            }
            if (!expansion.terms().isEmpty()) {
                String expanded = query + " " + String.join(" ", expansion.terms());
                SearchOutcome wide = consistentSearcher.search(expanded, algorithm, Math.min(limit * 2, properties.getSearch().getMaxLimit()),
                        scopes.allowed(scope), liveCheck).outcome();
                outcome = MeaningFusion.fuse(outcome, wide, limit);
            }
        }
        double rankingMs = (System.nanoTime() - start) / 1_000_000.0;

        List<Long> ids = outcome.results().stream().map(ScoredDocument::documentId).toList();
        Map<Long, String> contents = loadContents(ids, documents);
        Map<Long, Map<String, String>> metadata = new HashMap<>();
        if (!ids.isEmpty()) {
            for (DocumentMetadata m : metadataRepository.findForDocuments(ids)) {
                metadata.computeIfAbsent(m.getDocument().getId(), k -> new LinkedHashMap<>()).put(m.getKey(), m.getValue());
            }
        }

        List<SearchResultDto> results = new ArrayList<>();
        int rank = 1;
        for (ScoredDocument scored : outcome.results()) {
            Document document = documents.get(scored.documentId());
            if (document == null || !scope.matches(document)) {
                continue; // deleted between ranking and loading, or not in this library
            }
            String text = contents.getOrDefault(scored.documentId(), "");
            SnippetGenerator.Snippet snippet = snippetGenerator.generate(text, outcome.queryTerms(),
                    locationsFor(scored.documentId(), text));
            List<String> matching = scored.matchedTerms().stream()
                    .map(term -> snippet.surfaceForms().getOrDefault(term, term))
                    .distinct()
                    .toList();
            results.add(new SearchResultDto(
                    rank++,
                    document.getId(),
                    document.getTitle(),
                    snippet.text(),
                    snippet.highlights().stream().map(h -> new SearchResultDto.HighlightDto(h.start(), h.end())).toList(),
                    scored.score(),
                    matching,
                    document.getFileType().name(),
                    document.getFileSize(),
                    document.getUploadedAt(),
                    document.getTokenCount(),
                    metadata.getOrDefault(document.getId(), Map.of())));
        }
        double totalMs = (System.nanoTime() - requestStart) / 1_000_000.0;

        if (record) recordAnalytics(query, algorithm, outcome.totalMatches(), totalMs);

        log.info("Search '{}' [{}] -> {} matches in {} ms", query, algorithm.label(), outcome.totalMatches(),
                String.format("%.2f", totalMs));
        return new SearchResponse(query, label, outcome.totalMatches(), results.size(),
                round(totalMs), round(rankingMs), outcome.queryTerms(), indexService.index().documentCount(), results,
                expansion.terms(), meaning ? expansion.method() : null);
    }

    /**
     * Document text for snippets. Kept in memory (bounded) so repeated searches skip reloading large
     * texts from the database; an entry is reused only while the document's token count is unchanged,
     * so re-indexed documents (e.g. after OCR) are reloaded.
     */
    private Map<Long, String> loadContents(List<Long> ids, Map<Long, Document> documents) {
        Map<Long, String> out = new HashMap<>();
        List<Long> missing = new ArrayList<>();
        for (Long id : ids) {
            Document d = documents.get(id);
            CachedContent c;
            synchronized (contentCache) {
                c = contentCache.get(id);
            }
            if (c != null && d != null && c.tokenCount() == d.getTokenCount()) {
                out.put(id, c.text());
            } else {
                missing.add(id);
            }
        }
        if (!missing.isEmpty()) {
            for (DocumentContent dc : contentRepository.findAllById(missing)) {
                out.put(dc.getDocumentId(), dc.getContent());
                Document d = documents.get(dc.getDocumentId());
                if (d != null && dc.getContent() != null) {
                    cacheContent(dc.getDocumentId(), new CachedContent(d.getTokenCount(), dc.getContent()));
                }
            }
        }
        return out;
    }

    private record CachedContent(int tokenCount, String text,
                                 java.util.concurrent.atomic.AtomicReference<SnippetGenerator.TermLocations> locations) {
        CachedContent(int tokenCount, String text) {
            this(tokenCount, text, new java.util.concurrent.atomic.AtomicReference<>());
        }
    }

    /** Term positions for snippets, stored with the cached text (same memory bound, same document version). */
    private SnippetGenerator.TermLocations locationsFor(long id, String text) {
        CachedContent cached;
        synchronized (contentCache) {
            cached = contentCache.get(id);
        }
        if (cached != null && cached.text() == text) {
            SnippetGenerator.TermLocations loc = cached.locations().get();
            if (loc == null) {
                loc = snippetGenerator.locate(text);
                cached.locations().set(loc);
            }
            return loc;
        }
        return snippetGenerator.locate(text);
    }

    private static final long CONTENT_CACHE_CHARS = 3_000_000; // ~6 MB text + ~6 MB positions at most
    private final Map<Long, CachedContent> contentCache = new LinkedHashMap<>(64, 0.75f, true);
    private long cachedChars;

    private void cacheContent(long id, CachedContent content) {
        synchronized (contentCache) {
            if (content.text().length() > CONTENT_CACHE_CHARS / 4) return;
            CachedContent old = contentCache.put(id, content);
            if (old != null) cachedChars -= old.text().length();
            cachedChars += content.text().length();
            var it = contentCache.entrySet().iterator();
            while (cachedChars > CONTENT_CACHE_CHARS && it.hasNext()) {
                cachedChars -= it.next().getValue().text().length();
                it.remove();
            }
        }
    }

    /** Search history is written in the background so the response is not held up by database writes. */
    private final java.util.concurrent.ExecutorService analyticsWriter = java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "search-analytics");
        t.setDaemon(true);
        return t;
    });

    private void recordAnalytics(String query, RankingAlgorithm algorithm, int results, double ms) {
        com.nexus.vault.Scope scope = com.nexus.vault.Scope.current();
        if (scope.isPrivateWorkspace()) {
            // Private searches never appear in the public history/dashboard; they go to the workspace audit log.
            audit.record("SEARCH", null, query);
            return;
        }
        try {
            analyticsWriter.execute(() -> recordAnalyticsNow(query, algorithm, results, ms));
        } catch (RuntimeException e) {
            recordAnalyticsNow(query, algorithm, results, ms);
        }
    }

    private void recordAnalyticsNow(String query, RankingAlgorithm algorithm, int results, double ms) {
        try {
            analytics.record(query, algorithm, results, ms);
        } catch (RuntimeException e) {
            // Analytics must never break search; the failure is logged, not hidden from operators.
            log.error("Could not record search analytics", e);
        }
    }

    static boolean isMeaningMode(String value) {
        if (value == null) return false;
        String v = value.trim().toUpperCase(java.util.Locale.ROOT);
        return v.equals("SEMANTIC") || v.equals("HYBRID") || v.equals("MEANING");
    }

    private static double round(double ms) {
        return Math.round(ms * 1000.0) / 1000.0;
    }
}
