package com.nexus.service;

import com.nexus.document.DocumentStorageService;
import com.nexus.document.ExtractedText;
import com.nexus.document.TextExtractionService;
import com.nexus.dto.DocumentDetailDto;
import com.nexus.dto.DocumentSummaryDto;
import com.nexus.dto.RebuildResponse;
import com.nexus.dto.UploadResponse;
import com.nexus.entity.Document;
import com.nexus.entity.DocumentContent;
import com.nexus.entity.DocumentMetadata;
import com.nexus.entity.FileType;
import com.nexus.exception.DocumentNotFoundException;
import com.nexus.exception.DocumentProcessingException;
import com.nexus.exception.InvalidRequestException;
import com.nexus.exception.NexusException;
import com.nexus.exception.StorageException;
import com.nexus.exception.UnsupportedDocumentTypeException;
import com.nexus.indexing.IndexService;
import com.nexus.pdf.PdfPageService;
import com.nexus.entity.DocumentStatus;
import com.nexus.repository.DocumentContentRepository;
import com.nexus.repository.DocumentMetadataRepository;
import com.nexus.repository.DocumentRepository;
import com.nexus.repository.IndexEntryRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Upload, listing, details and deletion of documents. */
@Service
public class DocumentService {

    private static final Logger log = LoggerFactory.getLogger(DocumentService.class);
    private static final int PREVIEW_CHARS = 3000;

    private final DocumentRepository documentRepository;
    private final DocumentContentRepository contentRepository;
    private final DocumentMetadataRepository metadataRepository;
    private final IndexEntryRepository indexEntryRepository;
    private final DocumentStorageService storageService;
    private final TextExtractionService extractionService;
    private final IndexService indexService;
    private final PdfPageService pdfPages;
    private final com.nexus.vault.AuditService audit;
    private final com.nexus.pdf.OcrService ocr;

    public DocumentService(DocumentRepository documentRepository, DocumentContentRepository contentRepository,
                           DocumentMetadataRepository metadataRepository, IndexEntryRepository indexEntryRepository,
                           DocumentStorageService storageService, TextExtractionService extractionService,
                           IndexService indexService, PdfPageService pdfPages, com.nexus.vault.AuditService audit,
                           com.nexus.pdf.OcrService ocr) {
        this.audit = audit;
        this.ocr = ocr;
        this.documentRepository = documentRepository;
        this.contentRepository = contentRepository;
        this.metadataRepository = metadataRepository;
        this.indexEntryRepository = indexEntryRepository;
        this.storageService = storageService;
        this.extractionService = extractionService;
        this.indexService = indexService;
        this.pdfPages = pdfPages;
    }

    /** Outcome of one upload: the document plus an optional note (e.g. duplicate skipped, OCR running). */
    private record Uploaded(DocumentSummaryDto document, String note, boolean duplicate) {
    }

    /** Uploads several files; one failing file does not abort the others. */
    public UploadResponse uploadAll(List<MultipartFile> files) {
        if (files == null || files.isEmpty()) {
            throw new InvalidRequestException("No files were provided. Send one or more files in the 'files' field.");
        }
        if (files.size() == 1) {
            // Single file: let errors propagate so the client gets the precise HTTP status.
            Uploaded up = uploadOne(files.get(0));
            return new UploadResponse(1, 0, List.of(new UploadResponse.FileResult(up.document().originalFilename(), true,
                    up.document(), null, up.note(), up.duplicate())));
        }
        List<UploadResponse.FileResult> results = new ArrayList<>();
        int ok = 0;
        for (MultipartFile file : files) {
            String name = file.getOriginalFilename();
            try {
                Uploaded up = uploadOne(file);
                results.add(new UploadResponse.FileResult(name, true, up.document(), null, up.note(), up.duplicate()));
                ok++;
            } catch (NexusException e) {
                results.add(new UploadResponse.FileResult(name, false, null, e.getMessage(), null, false));
            }
        }
        return new UploadResponse(ok, files.size() - ok, results);
    }

    /**
     * Validates, stores, extracts and indexes one file. If extraction or indexing fails after the
     * file was stored, the document is kept with status FAILED (visible in the listing) and the
     * error is rethrown.
     */
    public DocumentSummaryDto upload(MultipartFile file) {
        return uploadOne(file).document();
    }

    private Uploaded uploadOne(MultipartFile file) {
        com.nexus.vault.Scope scope = com.nexus.vault.Scope.current();
        if (!scope.signedIn()) {
            throw new com.nexus.vault.VaultException(org.springframework.http.HttpStatus.UNAUTHORIZED, "SIGN_IN_REQUIRED",
                    "Sign in to upload documents. They stay private to your account.");
        }
        if (!scope.canWrite()) {
            throw new com.nexus.vault.VaultException(org.springframework.http.HttpStatus.FORBIDDEN, "NO_ACCESS",
                    "Viewers cannot upload to this workspace. Ask the owner for editor access.");
        }
        String filename = cleanFilename(file.getOriginalFilename());
        if (file.isEmpty()) {
            throw new InvalidRequestException("'" + filename + "' is empty.");
        }
        FileType type = FileType.fromFilename(filename).orElseThrow(() -> new UnsupportedDocumentTypeException(
                "'" + filename + "' is not a supported format. Supported formats: " + FileType.supportedList() + "."));

        byte[] bytes;
        try {
            bytes = file.getBytes();
        } catch (IOException e) {
            throw new StorageException("Could not read the uploaded file.", e);
        }
        String detected = extractionService.verifyType(bytes, filename, type);

        // Already indexed (same bytes)? Don't process it again; for a PDF indexed before page search
        // existed, this fills in its stored original and page text instead of creating a duplicate.
        String checksum = sha256(bytes);
        Document existing = documentRepository.findFirstByChecksumAndStatusInAndWorkspaceIdOrderByIdAsc(checksum,
                List.of(DocumentStatus.INDEXED, DocumentStatus.INDEXING), scope.workspaceId()).orElse(null);
        if (existing != null) {
            String note = "This file already exists as \"" + existing.getOriginalFilename() + "\" (document #"
                    + existing.getId() + "). Please upload a new file.";
            if (existing.getFileType() == FileType.PDF && pdfPages.needsRepair(existing.getId())) {
                try {
                    pdfPages.repair(existing.getId(), bytes);
                    note = note + " Its pages were added for page search.";
                } catch (RuntimeException e) {
                    log.warn("Could not add pages for existing document {}: {}", existing.getId(), e.toString());
                }
            }
            log.info("Skipped duplicate upload '{}' (same content as document {})", filename, existing.getId());
            return new Uploaded(DocumentSummaryDto.from(existing), note, true);
        }

        boolean encrypt = scope.isPrivateWorkspace();
        String storagePath = storageService.store(bytes, type, encrypt);
        Document document = new Document(defaultTitle(filename), filename, type, detected, bytes.length,
                storagePath, checksum);
        document.markIndexing();
        document.setWorkspaceId(scope.workspaceId());
        document.setEncrypted(encrypt);
        try {
            document = documentRepository.save(document);
        } catch (RuntimeException e) {
            storageService.delete(storagePath);
            throw e;
        }
        long id = document.getId();
        audit.record("UPLOAD", id, filename + (encrypt ? " (encrypted)" : ""));
        log.info("Stored document {} '{}' ({} bytes, {})", id, filename, bytes.length, detected);

        PdfPageService.ProcessResult pages = null;
        if (type == FileType.PDF) {
            try {
                pdfPages.storeOriginal(id, bytes, encrypt);
                pages = pdfPages.extractPages(id, bytes);
            } catch (RuntimeException e) {
                // Page search is an addition: the document itself is still indexed as before.
                log.warn("Page extraction failed for document {}: {}", id, e.toString());
            }
        }
        String note = null;
        try {
            // PDFs: reuse the text already read page by page (one parse instead of two); Tika only when needed.
            ExtractedText extracted = type.isImage()
                    ? readImage(bytes, filename, type, detected)
                    : pages != null && PdfPageExtractorText.usable(pages.fullText())
                    ? new ExtractedText(pages.fullText(), pages.title(), detected, pages.metadata())
                    : extractionService.extract(bytes, filename);
            Map<String, String> metadata = new LinkedHashMap<>(extracted.metadata());
            if (extracted.title() != null) {
                metadata.put("embeddedTitle", extracted.title());
            }
            try {
                indexService.indexDocument(id, extracted.text(), detected, metadata);
            } catch (DocumentProcessingException e) {
                if (pages == null || pages.ocrPending() == 0) {
                    throw e;
                }
                // Scanned PDF without a text layer: it stays INDEXING and is indexed after OCR.
                note = "Scanned PDF — reading " + pages.ocrPending() + " page(s) with OCR; it becomes searchable when done.";
            }
        } catch (DocumentProcessingException e) {
            markFailed(id, e.getMessage());
            throw e;
        } catch (RuntimeException e) {
            log.error("Indexing failed for document {}", id, e);
            markFailed(id, "Indexing failed: " + e.getMessage());
            throw new DocumentProcessingException("Indexing failed for '" + filename + "'.", e);
        }
        if (pages != null && pages.ocrPending() > 0) {
            pdfPages.queueOcr(id);
            if (note == null) {
                note = pages.ocrPending() + " scanned page(s) are being read with OCR.";
            }
        }
        return new Uploaded(DocumentSummaryDto.from(documentRepository.findById(id)
                .orElseThrow(() -> new DocumentNotFoundException(id))), note, false);
    }

    /** Photos, screenshots and scans: the text in the picture is read with Tesseract OCR. */
    private ExtractedText readImage(byte[] bytes, String filename, FileType type, String detected) {
        String text;
        try {
            text = ocr.readImage(bytes, type.extension());
        } catch (IOException e) {
            throw new DocumentProcessingException("Could not read the text in image '" + filename + "': " + e.getMessage() + ".", e);
        }
        if (text == null || text.isBlank()) {
            throw new DocumentProcessingException("No readable text was found in image '" + filename
                    + "'. Try a sharper, well-lit photo where the text is straight.");
        }
        Map<String, String> metadata = new LinkedHashMap<>();
        metadata.put("textSource", "OCR (Tesseract)");
        metadata.put("characters", String.valueOf(text.length()));
        return new ExtractedText(text, null, detected, metadata);
    }

    /** Most text sent for offline search, so the download stays small on phones. */
    private static final int OFFLINE_DOC_CHARS = 200_000;
    private static final int OFFLINE_TOTAL_CHARS = 4_000_000;

    /**
     * Extracted text of the public library's indexed documents, for searching on the device without
     * internet (installed app). Private workspaces are never included: they stay encrypted on the server.
     */
    @Transactional(readOnly = true)
    public List<Map<String, Object>> offlinePack() {
        com.nexus.vault.Scope scope = com.nexus.vault.Scope.current();
        if (scope.isPrivateWorkspace()) {
            return List.of();
        }
        List<Map<String, Object>> out = new ArrayList<>();
        int total = 0;
        for (Document d : documentRepository.findAllByOrderByUploadedAtDesc()) {
            if (!scope.matches(d) || d.isEncrypted() || d.getStatus() != DocumentStatus.INDEXED) continue;
            String text = contentRepository.findById(d.getId()).map(DocumentContent::getContent).orElse("");
            if (text.isBlank()) continue;
            if (text.length() > OFFLINE_DOC_CHARS) text = text.substring(0, OFFLINE_DOC_CHARS);
            if (total + text.length() > OFFLINE_TOTAL_CHARS) break;
            total += text.length();
            Map<String, Object> doc = new LinkedHashMap<>();
            doc.put("id", d.getId());
            doc.put("title", d.getTitle());
            doc.put("filename", d.getOriginalFilename());
            doc.put("fileType", d.getFileType().name());
            doc.put("uploadedAt", d.getUploadedAt());
            doc.put("checksum", d.getChecksum());
            // PDFs: the text of each page, so offline search can show "page 46 of 163" like online.
            if (d.getFileType() == FileType.PDF) {
                try {
                    PdfPageService.StoredPages sp = pdfPages.storedPages(d.getId());
                    if (!sp.pages().isEmpty()) {
                        List<Object[]> pages = new ArrayList<>();
                        int chars = 0;
                        for (Object[] row : sp.pages()) {
                            String t = row[1] == null ? "" : (String) row[1];
                            if (chars + t.length() > OFFLINE_DOC_CHARS) break;
                            chars += t.length();
                            pages.add(new Object[]{row[0], t});
                        }
                        doc.put("pageCount", sp.pageCount());
                        doc.put("pages", pages);
                    }
                } catch (RuntimeException e) {
                    // pages unavailable: the whole text still works
                }
            }
            doc.put("text", text);
            out.add(doc);
        }
        return out;
    }

    private void markFailed(long id, String message) {
        try {
            documentRepository.findById(id).ifPresent(d -> {
                d.markFailed(message);
                documentRepository.save(d);
            });
        } catch (RuntimeException e) {
            log.error("Could not mark document {} as failed", id, e);
        }
    }

    @Transactional(readOnly = true)
    public List<DocumentSummaryDto> list() {
        com.nexus.vault.Scope scope = com.nexus.vault.Scope.current();
        return documentRepository.findAllByOrderByUploadedAtDesc().stream().filter(scope::matches)
                .map(DocumentSummaryDto::from).toList();
    }

    @Transactional(readOnly = true)
    public DocumentDetailDto details(long id) {
        Document document = visible(id);
        Map<String, String> metadata = new LinkedHashMap<>();
        for (DocumentMetadata m : metadataRepository.findForDocument(id)) {
            metadata.put(m.getKey(), m.getValue());
        }
        List<DocumentDetailDto.TermFrequencyDto> topTerms = indexEntryRepository
                .findTop15ByDocumentIdOrderByTermFrequencyDescTermAsc(id).stream()
                .map(e -> new DocumentDetailDto.TermFrequencyDto(e.getTerm(), e.getTermFrequency()))
                .toList();
        String content = contentRepository.findById(id).map(DocumentContent::getContent).orElse("");
        String preview = content.length() > PREVIEW_CHARS ? content.substring(0, PREVIEW_CHARS) + " …" : content;
        return new DocumentDetailDto(DocumentSummaryDto.from(document), document.getChecksum(),
                indexService.index().contains(id), metadata, topTerms, preview, content.length());
    }

    /** Resolves the stored original for download. */
    @Transactional(readOnly = true)
    public StoredFile original(long id) {
        Document document = visible(id);
        audit.record("DOWNLOAD", id, document.getOriginalFilename());
        if (document.isEncrypted() && storageService.exists(document.getStoragePath())) {
            return new StoredFile(null, storageService.read(document.getStoragePath()), document.getOriginalFilename(),
                    document.getFileType().mediaType());
        }
        if (!storageService.exists(document.getStoragePath())) {
            // The local disk may have been reset; PDFs keep a copy in the database.
            byte[] bytes = pdfPages.original(id).orElseThrow(() -> new DocumentNotFoundException(id));
            return new StoredFile(null, bytes, document.getOriginalFilename(), document.getFileType().mediaType());
        }
        return new StoredFile(storageService.path(document.getStoragePath()), null, document.getOriginalFilename(),
                document.getFileType().mediaType());
    }

    /** Either a file on disk ({@code path}) or bytes from the database ({@code bytes}). */
    public record StoredFile(Path path, byte[] bytes, String filename, String mediaType) {
    }

    public void delete(long id) {
        Document doc = visible(id);
        if (!com.nexus.vault.Scope.current().canWrite()) {
            throw new com.nexus.vault.VaultException(org.springframework.http.HttpStatus.FORBIDDEN, "NO_ACCESS",
                    "Viewers cannot delete documents in this workspace.");
        }
        audit.record("DELETE", id, doc.getOriginalFilename());
        deleteUnchecked(id);
    }

    /** Deletes without a scope check (used when a workspace owner deletes the whole workspace). */
    public void deleteUnchecked(long id) {
        Document removed = indexService.deleteDocument(id);
        storageService.delete(removed.getStoragePath());
        log.info("Deleted document {} '{}'", id, removed.getOriginalFilename());
    }

    public RebuildResponse rebuildIndex() {
        return indexService.rebuild();
    }

    static String cleanFilename(String original) {
        String name = StringUtils.getFilename(original == null ? "" : original.replace('\\', '/'));
        if (name == null || name.isBlank()) {
            throw new InvalidRequestException("The uploaded file has no name.");
        }
        return name.strip();
    }

    static String defaultTitle(String filename) {
        int dot = filename.lastIndexOf('.');
        String base = dot > 0 ? filename.substring(0, dot) : filename;
        String spaced = base.replaceAll("[_\\-]+", " ").replaceAll("\\s+", " ").strip();
        if (spaced.isEmpty()) return filename;
        return Character.toUpperCase(spaced.charAt(0)) + spaced.substring(1);
    }

    private static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The document if it belongs to the caller's current library (public or private workspace), else 404. */
    public Document visible(long id) {
        Document d = documentRepository.findById(id).orElseThrow(() -> new DocumentNotFoundException(id));
        if (!com.nexus.vault.Scope.current().matches(d)) {
            throw new DocumentNotFoundException(id);
        }
        return d;
    }

    /** Whether page text from the single PDF pass is enough to index without a second parse. */
    static final class PdfPageExtractorText {
        private PdfPageExtractorText() {
        }

        static boolean usable(String text) {
            if (text == null) return false;
            int letters = 0;
            for (int i = 0; i < text.length() && letters < 40; i++) {
                if (Character.isLetterOrDigit(text.charAt(i))) letters++;
            }
            return letters >= 40;
        }
    }

    /** Finds an indexed document with exactly this content (SHA-256), so the client can skip uploading it. */
    public java.util.Optional<DocumentSummaryDto> findByChecksum(String checksum) {
        if (checksum == null || !checksum.matches("[0-9a-fA-F]{64}")) {
            throw new InvalidRequestException("checksum must be a SHA-256 hex string.");
        }
        return documentRepository.findFirstByChecksumAndStatusInAndWorkspaceIdOrderByIdAsc(checksum.toLowerCase(java.util.Locale.ROOT),
                List.of(DocumentStatus.INDEXED, DocumentStatus.INDEXING), com.nexus.vault.Scope.current().workspaceId())
                .map(DocumentSummaryDto::from);
    }
}
