package com.nexus.pdf;

import com.nexus.document.DocumentStorageService;
import com.nexus.entity.Document;
import com.nexus.entity.DocumentMetadata;
import com.nexus.entity.DocumentStatus;
import com.nexus.entity.FileType;
import com.nexus.exception.DocumentProcessingException;
import com.nexus.indexing.IndexService;
import com.nexus.repository.DocumentMetadataRepository;
import com.nexus.repository.DocumentRepository;
import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Page-level PDF storage and processing for bulk PDF content search.
 * <ul>
 *   <li>Keeps the original PDF bytes in the database (the server's local disk may be wiped on restart).</li>
 *   <li>Stores the text of every page with its real page number; Postgres full-text indexes it.</li>
 *   <li>Scanned pages are OCR'd one document at a time on a background worker; progress is kept in
 *       {@code pdf_processing}, so work resumes after a restart and is never repeated.</li>
 *   <li>On startup, already-indexed PDFs that have no pages yet are processed once (backfill).</li>
 * </ul>
 */
@Service
public class PdfPageService {

    private static final Logger log = LoggerFactory.getLogger(PdfPageService.class);
    private static final int OCR_BATCH = 2;
    /** OCR starts without any progress after which a PDF is given up (e.g. it keeps running out of memory). */
    private static final int MAX_OCR_ATTEMPTS = 3;

    /**
     * Outcome of page extraction. {@code fullText}, {@code metadata} and {@code title} come from the same
     * single PDF pass so the upload does not need to parse the file a second time.
     */
    public record ProcessResult(int pageCount, int textPages, int ocrPending, boolean ocrQueued,
                                String fullText, Map<String, String> metadata, String title) {
        public ProcessResult(int pageCount, int textPages, int ocrPending, boolean ocrQueued) {
            this(pageCount, textPages, ocrPending, ocrQueued, "", Map.of(), null);
        }
    }

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final PdfPageExtractor extractor;
    private final com.nexus.vault.VaultCrypto crypto;
    private final OcrService ocr;
    private final DocumentRepository documentRepository;
    private final DocumentMetadataRepository metadataRepository;
    private final DocumentStorageService storageService;
    private final IndexService indexService;
    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "nexus-pdf-worker");
        t.setDaemon(true);
        t.setPriority(Thread.NORM_PRIORITY - 1);
        return t;
    });
    private final Map<Long, Object> locks = new ConcurrentHashMap<>();

    public PdfPageService(JdbcTemplate jdbc, TransactionTemplate tx, PdfPageExtractor extractor, OcrService ocr,
                          DocumentRepository documentRepository, DocumentMetadataRepository metadataRepository,
                          DocumentStorageService storageService, IndexService indexService, com.nexus.vault.VaultCrypto crypto) {
        this.crypto = crypto;
        this.jdbc = jdbc;
        this.tx = tx;
        this.extractor = extractor;
        this.ocr = ocr;
        this.documentRepository = documentRepository;
        this.metadataRepository = metadataRepository;
        this.storageService = storageService;
        this.indexService = indexService;
    }

    // ---------------------------------------------------------------- originals

    public void storeOriginal(long documentId, byte[] bytes) {
        storeOriginal(documentId, bytes, false);
    }

    /** Keeps the original in the database, encrypted at rest for private workspaces. */
    public void storeOriginal(long documentId, byte[] bytes, boolean encrypt) {
        if (encrypt) {
            bytes = crypto.seal(bytes);
        }
        jdbc.update("INSERT INTO document_files (document_id, data) VALUES (?, ?) ON CONFLICT (document_id) DO NOTHING",
                documentId, bytes);
    }

    /** Streams the stored original into {@code target}; false when no original is stored. */
    private boolean writeOriginal(long documentId, Path target) throws java.io.IOException {
        // Through original(): encrypted (private) files are decrypted before OCR reads them.
        Optional<byte[]> bytes = original(documentId);
        if (bytes.isEmpty()) {
            return false;
        }
        Files.write(target, bytes.get());
        return true;
    }

    /** Original bytes from the database, falling back to the local storage directory. */
    public Optional<byte[]> original(long documentId) {
        List<byte[]> rows = jdbc.query("SELECT data FROM document_files WHERE document_id = ?",
                (rs, i) -> rs.getBytes(1), documentId);
        if (!rows.isEmpty()) {
            return Optional.of(crypto.open(rows.get(0)));
        }
        return documentRepository.findById(documentId)
                .filter(d -> storageService.exists(d.getStoragePath()))
                .map(d -> storageService.read(d.getStoragePath()));
    }

    // ---------------------------------------------------------------- processing

    /** True when this PDF has no stored original or no extracted pages yet (e.g. uploaded before this feature). */
    public boolean needsRepair(long documentId) {
        Integer files = jdbc.queryForObject("SELECT count(*) FROM document_files WHERE document_id = ?", Integer.class, documentId);
        List<String> status = jdbc.queryForList("SELECT status FROM pdf_processing WHERE document_id = ?", String.class, documentId);
        return files == null || files == 0 || status.isEmpty() || "NO_ORIGINAL".equals(status.get(0)) || "FAILED".equals(status.get(0));
    }

    /**
     * Extracts and stores the text layer of every page. Pages without usable text are recorded as
     * pending OCR; call {@link #queueOcr(long)} after the document itself has been indexed.
     */
    public ProcessResult extractPages(long documentId, byte[] bytes) {
        synchronized (lockFor(documentId)) {
            PdfPageExtractor.Extraction extraction = extractor.extractAll(bytes);
            List<PdfPageExtractor.PageText> pages = extraction.pages();
            boolean canOcr = ocr.isAvailable();
            List<Object[]> rows = new ArrayList<>();
            int pending = 0;
            for (PdfPageExtractor.PageText page : pages) {
                if (page.needsOcr() && canOcr) {
                    pending++;
                } else if (!page.text().isBlank()) {
                    rows.add(new Object[]{documentId, page.pageNumber(), page.text(), false});
                }
            }
            int pendingFinal = pending;
            int skipped = canOcr ? 0 : (int) pages.stream().filter(PdfPageExtractor.PageText::needsOcr).count();
            tx.executeWithoutResult(s -> {
                jdbc.update("DELETE FROM document_pages WHERE document_id = ?", documentId);
                jdbc.batchUpdate("INSERT INTO document_pages (document_id, page_number, content, ocr) VALUES (?, ?, ?, ?)", rows);
                upsertStatus(documentId, pendingFinal > 0 ? "OCR_PENDING" : "DONE", pages.size(), pendingFinal, 0,
                        skipped > 0 ? skipped + " scanned page(s) could not be read: OCR (tesseract) is not installed." : null);
            });
            log.info("PDF {}: {} pages, {} with text, {} pending OCR", documentId, pages.size(), rows.size(), pending);
            String fullText = pages.stream().map(PdfPageExtractor.PageText::text).filter(t -> !t.isBlank())
                    .collect(java.util.stream.Collectors.joining("\n\n"));
            return new ProcessResult(pages.size(), rows.size(), pending, false, fullText, extraction.metadata(), extraction.title());
        }
    }

    /** Stores the original (if missing) and (re)extracts pages for a PDF that was indexed without them. */
    public ProcessResult repair(long documentId, byte[] bytes) {
        storeOriginal(documentId, bytes);
        ProcessResult r = extractPages(documentId, bytes);
        if (r.ocrPending() > 0) {
            queueOcr(documentId);
        }
        return r;
    }

    public void queueOcr(long documentId) {
        worker.submit(() -> runOcr(documentId));
    }

    private void runOcr(long documentId) {
        synchronized (lockFor(documentId)) {
            try {
                Optional<Document> doc = documentRepository.findById(documentId);
                if (doc.isEmpty()) {
                    return; // deleted meanwhile
                }
                List<Integer> pageCount = jdbc.queryForList("SELECT page_count FROM pdf_processing WHERE document_id = ? AND status = 'OCR_PENDING'",
                        Integer.class, documentId);
                if (pageCount.isEmpty()) {
                    return; // already done
                }
                // Each start is counted; progress resets the count. A PDF that keeps crashing the server
                // (e.g. out of memory) is stopped instead of being retried after every restart.
                Integer attempts = jdbc.queryForObject("UPDATE pdf_processing SET ocr_attempts = ocr_attempts + 1 "
                        + "WHERE document_id = ? RETURNING ocr_attempts", Integer.class, documentId);
                if (attempts != null && attempts > MAX_OCR_ATTEMPTS) {
                    jdbc.update("UPDATE pdf_processing SET status = 'FAILED', error_message = ?, updated_at = now() WHERE document_id = ?",
                            "OCR stopped: reading this scanned PDF needs more memory than the server has. "
                                    + "Pages already read remain searchable.", documentId);
                    reindexWithPages(documentId);
                    log.warn("PDF {}: OCR given up after {} attempts without progress", documentId, attempts - 1);
                    return;
                }
                Path pdfFile = Files.createTempFile("nexus-pdf-", ".pdf");
                try {
                    if (!writeOriginal(documentId, pdfFile)) {
                        upsertStatus(documentId, "NO_ORIGINAL", pageCount.get(0), 0, 0, "The original file is no longer stored.");
                        return;
                    }
                    // Pages still to OCR = all pages minus those already stored (text layer or earlier OCR),
                    // so a restart resumes without redoing pages and without re-reading the whole PDF.
                    List<Integer> stored = jdbc.queryForList("SELECT page_number FROM document_pages WHERE document_id = ?", Integer.class, documentId);
                    List<Integer> done = jdbc.queryForList("SELECT page_number FROM document_pages WHERE document_id = ? AND ocr", Integer.class, documentId);
                    List<Integer> todo = new ArrayList<>();
                    for (int p = 1; p <= pageCount.get(0); p++) {
                        if (!stored.contains(p)) todo.add(p);
                    }
                    int ocrDone = done.size();
                    for (int i = 0; i < todo.size(); i += OCR_BATCH) {
                        List<Integer> batch = todo.subList(i, Math.min(todo.size(), i + OCR_BATCH));
                        Map<Integer, String> texts = ocr.ocrPages(pdfFile, batch);
                        List<Object[]> rows = new ArrayList<>();
                        texts.forEach((page, text) -> rows.add(new Object[]{documentId, page, text.isBlank() ? " " : text, true}));
                        int doneSoFar = ocrDone + batch.size();
                        tx.executeWithoutResult(st -> {
                            jdbc.batchUpdate("INSERT INTO document_pages (document_id, page_number, content, ocr) VALUES (?, ?, ?, ?) "
                                    + "ON CONFLICT (document_id, page_number) DO UPDATE SET content = EXCLUDED.content, ocr = TRUE", rows);
                            jdbc.update("UPDATE pdf_processing SET ocr_done = ?, ocr_attempts = 0, updated_at = now() WHERE document_id = ?", doneSoFar, documentId);
                        });
                        ocrDone = doneSoFar;
                        if (documentRepository.findById(documentId).isEmpty()) {
                            return;
                        }
                    }
                    reindexWithPages(documentId);
                    upsertStatus(documentId, "DONE", pageCount.get(0), 0, ocrDone, null);
                    log.info("PDF {}: OCR finished for {} page(s)", documentId, todo.size());
                } finally {
                    Files.deleteIfExists(pdfFile);
                }
            } catch (Exception e) {
                log.warn("OCR failed for PDF {}: {}", documentId, e.toString());
                try {
                    jdbc.update("UPDATE pdf_processing SET status = 'FAILED', error_message = ?, updated_at = now() WHERE document_id = ?",
                            truncate("OCR failed: " + e.getMessage()), documentId);
                    documentRepository.findById(documentId).filter(d -> d.getStatus() == DocumentStatus.INDEXING).ifPresent(d -> {
                        d.markFailed("Text recognition (OCR) failed for this scanned PDF: " + e.getMessage());
                        documentRepository.save(d);
                    });
                } catch (RuntimeException ignored) {
                    // the document may have been deleted
                }
            }
        }
    }

    /** Re-indexes the whole document from its page texts so OCR'd pages are searchable everywhere. */
    private void reindexWithPages(long documentId) {
        Document document = documentRepository.findById(documentId).orElse(null);
        if (document == null) {
            return;
        }
        List<String> texts = jdbc.queryForList("SELECT content FROM document_pages WHERE document_id = ? ORDER BY page_number",
                String.class, documentId);
        String joined = String.join("\n\n", texts);
        Map<String, String> metadata = new LinkedHashMap<>();
        for (DocumentMetadata m : metadataRepository.findForDocument(documentId)) {
            metadata.put(m.getKey(), m.getValue());
        }
        Integer ocrPages = jdbc.queryForObject("SELECT count(*) FROM document_pages WHERE document_id = ? AND ocr", Integer.class, documentId);
        metadata.put("ocrPages", String.valueOf(ocrPages));
        try {
            indexService.indexDocument(documentId, joined, document.getContentType(), metadata);
        } catch (DocumentProcessingException e) {
            if (document.getStatus() != DocumentStatus.INDEXED) {
                document.markFailed("No readable text was found, even with OCR (the scan may be blank or unreadable).");
                documentRepository.save(document);
            }
        }
    }

    // ---------------------------------------------------------------- startup: resume + backfill

    @EventListener(ApplicationReadyEvent.class)
    public void onReady() {
        worker.submit(this::resumeAndBackfill);
    }

    private void resumeAndBackfill() {
        try {
            Thread.sleep(45_000); // let the server start serving requests before heavy background work
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return;
        }
        try {
            for (Long id : jdbc.queryForList("SELECT document_id FROM pdf_processing WHERE status = 'OCR_PENDING' ORDER BY document_id", Long.class)) {
                queueOcr(id);
            }
            List<Long> missing = jdbc.queryForList("""
                    SELECT d.id FROM documents d
                    LEFT JOIN pdf_processing p ON p.document_id = d.id
                    WHERE d.file_type = 'PDF' AND d.status IN ('INDEXED', 'INDEXING') AND p.document_id IS NULL
                    ORDER BY d.id""", Long.class);
            if (!missing.isEmpty()) {
                log.info("Extracting pages for {} PDF(s) indexed before page search existed", missing.size());
            }
            for (Long id : missing) {
                try {
                    Optional<byte[]> bytes = original(id);
                    if (bytes.isEmpty()) {
                        upsertStatus(id, "NO_ORIGINAL", 0, 0, 0,
                                "The original file is no longer stored; upload it again to enable page search.");
                        continue;
                    }
                    storeOriginal(id, bytes.get());
                    ProcessResult r = extractPages(id, bytes.get());
                    if (r.ocrPending() > 0) {
                        queueOcr(id);
                    }
                } catch (RuntimeException e) {
                    log.warn("Backfill failed for PDF {}: {}", id, e.toString());
                    upsertStatus(id, "FAILED", 0, 0, 0, truncate("Page extraction failed: " + e.getMessage()));
                }
            }
        } catch (RuntimeException e) {
            log.warn("PDF backfill did not complete: {}", e.toString());
        }
    }

    // ---------------------------------------------------------------- helpers

    public Map<String, Object> status() {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("pdfDocuments", jdbc.queryForObject("SELECT count(*) FROM documents WHERE file_type = 'PDF'", Long.class));
        out.put("documentsWithPages", jdbc.queryForObject("SELECT count(DISTINCT document_id) FROM document_pages", Long.class));
        out.put("pagesIndexed", jdbc.queryForObject("SELECT count(*) FROM document_pages", Long.class));
        out.put("ocrPages", jdbc.queryForObject("SELECT count(*) FROM document_pages WHERE ocr", Long.class));
        out.put("ocrPendingDocuments", jdbc.queryForObject("SELECT count(*) FROM pdf_processing WHERE status = 'OCR_PENDING'", Long.class));
        out.put("missingOriginals", jdbc.queryForObject("SELECT count(*) FROM pdf_processing WHERE status = 'NO_ORIGINAL'", Long.class));
        out.put("failed", jdbc.queryForObject("SELECT count(*) FROM pdf_processing WHERE status = 'FAILED'", Long.class));
        out.put("ocrAvailable", ocr.isAvailable());
        return out;
    }

    public boolean isPdf(Document document) {
        return document.getFileType() == FileType.PDF;
    }

    private void upsertStatus(long documentId, String status, int pageCount, int pending, int done, String error) {
        jdbc.update("""
                INSERT INTO pdf_processing (document_id, status, page_count, ocr_pending, ocr_done, error_message, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, now())
                ON CONFLICT (document_id) DO UPDATE SET status = EXCLUDED.status, page_count = EXCLUDED.page_count,
                    ocr_pending = EXCLUDED.ocr_pending, ocr_done = EXCLUDED.ocr_done,
                    error_message = EXCLUDED.error_message, updated_at = now()""",
                documentId, status, pageCount, pending, done, error == null ? null : truncate(error));
    }

    private Object lockFor(long documentId) {
        return locks.computeIfAbsent(documentId, k -> new Object());
    }

    private static String truncate(String s) {
        return s == null ? null : s.length() > 1900 ? s.substring(0, 1900) : s;
    }

    @PreDestroy
    void shutdown() throws InterruptedException {
        worker.shutdownNow();
        worker.awaitTermination(5, TimeUnit.SECONDS);
    }

    /** The text of each stored page, in order, with total page count (for page-by-page search offline). */
    public record StoredPages(int pageCount, List<Object[]> pages) {
    }

    public StoredPages storedPages(long documentId) {
        List<Object[]> rows = jdbc.query("SELECT page_number, content FROM document_pages WHERE document_id = ? ORDER BY page_number",
                (rs, i) -> new Object[]{rs.getInt(1), rs.getString(2)}, documentId);
        int count = rows.isEmpty() ? 0 : (int) rows.get(rows.size() - 1)[0];
        try {
            List<Integer> c = jdbc.queryForList("SELECT page_count FROM pdf_processing WHERE document_id = ?", Integer.class, documentId);
            if (!c.isEmpty() && c.get(0) != null) count = Math.max(count, c.get(0));
        } catch (RuntimeException e) {
            // no processing row: use the last stored page number
        }
        return new StoredPages(count, rows);
    }
}
