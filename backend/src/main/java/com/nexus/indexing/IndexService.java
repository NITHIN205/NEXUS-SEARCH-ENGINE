package com.nexus.indexing;

import com.nexus.document.DocumentStorageService;
import com.nexus.document.ExtractedText;
import com.nexus.document.TextExtractionService;
import com.nexus.dto.RebuildResponse;
import com.nexus.entity.Document;
import com.nexus.entity.DocumentContent;
import com.nexus.entity.DocumentMetadata;
import com.nexus.entity.DocumentStatus;
import com.nexus.exception.DocumentNotFoundException;
import com.nexus.exception.DocumentProcessingException;
import com.nexus.exception.IndexingException;
import com.nexus.repository.DocumentContentRepository;
import com.nexus.repository.DocumentMetadataRepository;
import com.nexus.repository.DocumentRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.data.domain.Sort;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.ReentrantReadWriteLock;

/**
 * Owns the lifecycle of the inverted index.
 *
 * <ul>
 *   <li>On startup the in-memory index is loaded from the persisted postings.</li>
 *   <li>Indexing a document writes content, metadata and postings in one transaction, then
 *       publishes the postings to the in-memory index only after the commit succeeded.</li>
 *   <li>A rebuild re-extracts every stored original, rewrites all postings and swaps the
 *       freshly built index in atomically.</li>
 * </ul>
 *
 * Single-document mutations take a shared lock and rebuilds an exclusive one, so a rebuild can
 * never silently drop a document that was uploaded or deleted while it ran.
 */
@Service
public class IndexService {

    private static final Logger log = LoggerFactory.getLogger(IndexService.class);

    private final InvertedIndex index;
    private final TextProcessor textProcessor;
    private final IndexPersistence persistence;
    private final DocumentRepository documentRepository;
    private final DocumentContentRepository contentRepository;
    private final DocumentMetadataRepository metadataRepository;
    private final TextExtractionService extractionService;
    private final DocumentStorageService storageService;
    private final TransactionTemplate tx;

    private final ReentrantReadWriteLock mutationLock = new ReentrantReadWriteLock();

    private volatile IndexStatus status = IndexStatus.INITIALIZING;
    private volatile String lastError;
    private volatile Instant lastRebuildAt;

    public IndexService(InvertedIndex index, TextProcessor textProcessor, IndexPersistence persistence,
                        DocumentRepository documentRepository, DocumentContentRepository contentRepository,
                        DocumentMetadataRepository metadataRepository, TextExtractionService extractionService,
                        DocumentStorageService storageService, PlatformTransactionManager transactionManager) {
        this.index = index;
        this.textProcessor = textProcessor;
        this.persistence = persistence;
        this.documentRepository = documentRepository;
        this.contentRepository = contentRepository;
        this.metadataRepository = metadataRepository;
        this.extractionService = extractionService;
        this.storageService = storageService;
        this.tx = new TransactionTemplate(transactionManager);
    }

    @EventListener(ApplicationReadyEvent.class)
    public void loadOnStartup() {
        try {
            loadFromDatabase();
        } catch (RuntimeException e) {
            status = IndexStatus.ERROR;
            lastError = e.getMessage();
            log.error("Failed to load the inverted index from the database", e);
        }
    }

    /** Rebuilds the in-memory index from the persisted postings (no re-extraction). */
    public void loadFromDatabase() {
        long start = System.nanoTime();
        mutationLock.writeLock().lock();
        try {
            status = IndexStatus.INITIALIZING;
            Map<Long, Integer> lengths = new HashMap<>();
            for (Document d : documentRepository.findByStatus(DocumentStatus.INDEXED)) {
                lengths.put(d.getId(), d.getTokenCount());
            }
            InvertedIndex fresh = new InvertedIndex();
            TransactionTemplate readOnly = new TransactionTemplate(tx.getTransactionManager());
            readOnly.setReadOnly(true);
            Long postings = readOnly.execute(s -> persistence.loadInto(fresh, lengths));
            index.replaceWith(fresh);
            status = IndexStatus.READY;
            lastError = null;
            log.info("Inverted index loaded: {} documents, {} terms, {} postings in {} ms",
                    index.documentCount(), index.vocabularySize(), postings, (System.nanoTime() - start) / 1_000_000);
        } finally {
            mutationLock.writeLock().unlock();
        }
    }

    /**
     * Analyzes {@code content}, persists content/metadata/postings and marks the document INDEXED.
     *
     * @throws DocumentProcessingException when the text contains no indexable terms
     */
    public ProcessedDocument indexDocument(long documentId, String content, String detectedType,
                                           Map<String, String> metadata) {
        ProcessedDocument processed = textProcessor.process(content);
        if (processed.length() == 0) {
            throw new DocumentProcessingException(
                    "No searchable text was found in this document (it may be empty or a scanned image).");
        }
        mutationLock.readLock().lock();
        try {
            tx.executeWithoutResult(s -> persistIndexedDocument(documentId, content, metadata, processed));
            index.addDocument(documentId, processed);
            log.info("Indexed document {} ({}): {} tokens, {} unique terms", documentId, detectedType,
                    processed.length(), processed.uniqueTerms());
            return processed;
        } finally {
            mutationLock.readLock().unlock();
        }
    }

    private void persistIndexedDocument(long documentId, String content, Map<String, String> metadata,
                                        ProcessedDocument processed) {
        Document document = documentRepository.findById(documentId)
                .orElseThrow(() -> new DocumentNotFoundException(documentId));
        DocumentContent stored = contentRepository.findById(documentId).orElse(null);
        if (stored == null) {
            contentRepository.save(new DocumentContent(documentId, content));
        } else {
            stored.setContent(content);
        }
        if (metadata != null) {
            metadataRepository.deleteForDocument(documentId);
            metadata.forEach((k, v) -> metadataRepository.save(new DocumentMetadata(document, k, v)));
        }
        persistence.replaceEntries(documentId, processed);
        document.markIndexed(processed.length(), processed.uniqueTerms(), Instant.now());
        documentRepository.save(document);
    }

    /** Deletes a document row (cascading to content, metadata and postings) and removes it from memory. */
    public Document deleteDocument(long documentId) {
        mutationLock.readLock().lock();
        try {
            Document removed = tx.execute(s -> {
                Document document = documentRepository.findById(documentId)
                        .orElseThrow(() -> new DocumentNotFoundException(documentId));
                persistence.deleteEntries(documentId);
                documentRepository.delete(document);
                return document;
            });
            index.removeDocument(documentId);
            return removed;
        } finally {
            mutationLock.readLock().unlock();
        }
    }

    /** Full rebuild from the stored originals. */
    public RebuildResponse rebuild() {
        boolean acquired;
        try {
            acquired = mutationLock.writeLock().tryLock(30, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            acquired = false;
        }
        if (!acquired) {
            throw new IndexingException(HttpStatus.CONFLICT,
                    "The index is busy (another rebuild or upload is in progress). Try again shortly.");
        }
        long start = System.nanoTime();
        IndexStatus previous = status;
        status = IndexStatus.REBUILDING;
        try {
            InvertedIndex fresh = new InvertedIndex();
            int indexed = 0;
            int failed = 0;
            List<Document> documents = documentRepository.findAll(Sort.by("id"));
            for (Document document : documents) {
                long id = document.getId();
                try {
                    String content = contentForRebuild(document);
                    ProcessedDocument processed = textProcessor.process(content);
                    if (processed.length() == 0) {
                        throw new DocumentProcessingException("No searchable text was found in this document.");
                    }
                    tx.executeWithoutResult(s -> persistIndexedDocument(id, content, null, processed));
                    fresh.addDocument(id, processed);
                    indexed++;
                } catch (RuntimeException e) {
                    failed++;
                    log.warn("Rebuild: document {} could not be indexed: {}", id, e.getMessage());
                    String message = e.getMessage();
                    tx.executeWithoutResult(s -> {
                        persistence.deleteEntries(id);
                        documentRepository.findById(id).ifPresent(d -> {
                            d.markFailed(message);
                            documentRepository.save(d);
                        });
                    });
                }
            }
            index.replaceWith(fresh);
            status = IndexStatus.READY;
            lastError = null;
            lastRebuildAt = Instant.now();
            long durationMs = (System.nanoTime() - start) / 1_000_000;
            log.info("Index rebuilt: {} indexed, {} failed, {} terms in {} ms", indexed, failed,
                    fresh.vocabularySize(), durationMs);
            return new RebuildResponse(indexed, failed, fresh.vocabularySize(), fresh.totalPostings(), durationMs,
                    lastRebuildAt);
        } catch (RuntimeException e) {
            status = previous == IndexStatus.REBUILDING ? IndexStatus.ERROR : previous;
            lastError = e.getMessage();
            if (e instanceof IndexingException ie) throw ie;
            throw new IndexingException("Index rebuild failed: " + e.getMessage(), e);
        } finally {
            mutationLock.writeLock().unlock();
        }
    }

    /** Re-extracts from the stored original when available, otherwise falls back to the stored text. */
    private String contentForRebuild(Document document) {
        if (storageService.exists(document.getStoragePath())) {
            byte[] bytes = storageService.read(document.getStoragePath());
            ExtractedText extracted = extractionService.extract(bytes, document.getOriginalFilename());
            return extracted.text();
        }
        return contentRepository.findById(document.getId())
                .map(DocumentContent::getContent)
                .orElseThrow(() -> new DocumentProcessingException(
                        "The original file and the extracted text are both missing."));
    }

    public IndexStatus status() {
        return status;
    }

    public String lastError() {
        return lastError;
    }

    public Instant lastRebuildAt() {
        return lastRebuildAt;
    }

    public InvertedIndex index() {
        return index;
    }
}
