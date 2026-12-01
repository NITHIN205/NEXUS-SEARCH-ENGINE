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

    public DocumentService(DocumentRepository documentRepository, DocumentContentRepository contentRepository,
                           DocumentMetadataRepository metadataRepository, IndexEntryRepository indexEntryRepository,
                           DocumentStorageService storageService, TextExtractionService extractionService,
                           IndexService indexService) {
        this.documentRepository = documentRepository;
        this.contentRepository = contentRepository;
        this.metadataRepository = metadataRepository;
        this.indexEntryRepository = indexEntryRepository;
        this.storageService = storageService;
        this.extractionService = extractionService;
        this.indexService = indexService;
    }

    /** Uploads several files; one failing file does not abort the others. */
    public UploadResponse uploadAll(List<MultipartFile> files) {
        if (files == null || files.isEmpty()) {
            throw new InvalidRequestException("No files were provided. Send one or more files in the 'files' field.");
        }
        if (files.size() == 1) {
            // Single file: let errors propagate so the client gets the precise HTTP status.
            DocumentSummaryDto doc = upload(files.get(0));
            return new UploadResponse(1, 0, List.of(new UploadResponse.FileResult(doc.originalFilename(), true, doc, null)));
        }
        List<UploadResponse.FileResult> results = new ArrayList<>();
        int ok = 0;
        for (MultipartFile file : files) {
            String name = file.getOriginalFilename();
            try {
                DocumentSummaryDto doc = upload(file);
                results.add(new UploadResponse.FileResult(name, true, doc, null));
                ok++;
            } catch (NexusException e) {
                results.add(new UploadResponse.FileResult(name, false, null, e.getMessage()));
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

        String storagePath = storageService.store(bytes, type);
        Document document = new Document(defaultTitle(filename), filename, type, detected, bytes.length,
                storagePath, sha256(bytes));
        document.markIndexing();
        try {
            document = documentRepository.save(document);
        } catch (RuntimeException e) {
            storageService.delete(storagePath);
            throw e;
        }
        long id = document.getId();
        log.info("Stored document {} '{}' ({} bytes, {})", id, filename, bytes.length, detected);

        try {
            ExtractedText extracted = extractionService.extract(bytes, filename);
            Map<String, String> metadata = new LinkedHashMap<>(extracted.metadata());
            if (extracted.title() != null) {
                metadata.put("embeddedTitle", extracted.title());
            }
            indexService.indexDocument(id, extracted.text(), detected, metadata);
        } catch (DocumentProcessingException e) {
            markFailed(id, e.getMessage());
            throw e;
        } catch (RuntimeException e) {
            log.error("Indexing failed for document {}", id, e);
            markFailed(id, "Indexing failed: " + e.getMessage());
            throw new DocumentProcessingException("Indexing failed for '" + filename + "'.", e);
        }
        return DocumentSummaryDto.from(documentRepository.findById(id).orElseThrow(() -> new DocumentNotFoundException(id)));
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
        return documentRepository.findAllByOrderByUploadedAtDesc().stream().map(DocumentSummaryDto::from).toList();
    }

    @Transactional(readOnly = true)
    public DocumentDetailDto details(long id) {
        Document document = documentRepository.findById(id).orElseThrow(() -> new DocumentNotFoundException(id));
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
        Document document = documentRepository.findById(id).orElseThrow(() -> new DocumentNotFoundException(id));
        if (!storageService.exists(document.getStoragePath())) {
            throw new DocumentNotFoundException(id);
        }
        return new StoredFile(storageService.path(document.getStoragePath()), document.getOriginalFilename(),
                document.getFileType().mediaType());
    }

    public record StoredFile(Path path, String filename, String mediaType) {
    }

    public void delete(long id) {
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
}
