package com.nexus.service;

import com.nexus.config.NexusProperties;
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
        String query = request.query() == null ? "" : request.query().strip();
        if (query.isEmpty()) {
            throw new InvalidRequestException("Search query must not be empty.");
        }
        RankingAlgorithm algorithm;
        try {
            algorithm = RankingAlgorithm.fromString(request.algorithm());
        } catch (IllegalArgumentException e) {
            throw new InvalidRequestException("Unsupported algorithm '" + request.algorithm() + "'. Use BM25 or TF-IDF.");
        }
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
            recordAnalytics(query, algorithm, 0, ms);
            return new SearchResponse(query, algorithm.label(), 0, 0, round(ms), 0.0,
                    textProcessor.queryTerms(query), 0, List.of());
        }

        long start = System.nanoTime();
        // Only documents that exist in PostgreSQL with status INDEXED may be returned; anything the
        // database does not confirm is evicted from the in-memory index (see ConsistentSearcher).
        Map<Long, Document> documents = new HashMap<>();
        ConsistentSearcher.Result searched = consistentSearcher.search(query, algorithm, limit, candidates -> {
            Set<Long> live = new HashSet<>();
            for (Document d : documentRepository.findAllById(candidates)) {
                if (d.getStatus() == DocumentStatus.INDEXED) {
                    documents.put(d.getId(), d);
                    live.add(d.getId());
                }
            }
            return live;
        });
        if (!searched.evicted().isEmpty()) {
            log.warn("Evicted {} stale document(s) from the in-memory index (not INDEXED in the database): {}",
                    searched.evicted().size(), searched.evicted());
        }
        SearchOutcome outcome = searched.outcome();
        double rankingMs = (System.nanoTime() - start) / 1_000_000.0;

        List<Long> ids = outcome.results().stream().map(ScoredDocument::documentId).toList();
        Map<Long, String> contents = contentRepository.findAllById(ids).stream()
                .collect(Collectors.toMap(DocumentContent::getDocumentId, DocumentContent::getContent));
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
            if (document == null) {
                continue; // deleted between ranking and loading
            }
            SnippetGenerator.Snippet snippet = snippetGenerator.generate(
                    contents.getOrDefault(scored.documentId(), ""), outcome.queryTerms());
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

        recordAnalytics(query, algorithm, outcome.totalMatches(), totalMs);

        log.info("Search '{}' [{}] -> {} matches in {} ms", query, algorithm.label(), outcome.totalMatches(),
                String.format("%.2f", totalMs));
        return new SearchResponse(query, algorithm.label(), outcome.totalMatches(), results.size(),
                round(totalMs), round(rankingMs), outcome.queryTerms(), indexService.index().documentCount(), results);
    }

    private void recordAnalytics(String query, RankingAlgorithm algorithm, int results, double ms) {
        try {
            analytics.record(query, algorithm, results, ms);
        } catch (RuntimeException e) {
            // Analytics must never break search; the failure is logged, not hidden from operators.
            log.error("Could not record search analytics", e);
        }
    }

    private static double round(double ms) {
        return Math.round(ms * 1000.0) / 1000.0;
    }
}
