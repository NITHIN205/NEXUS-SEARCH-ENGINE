package com.nexus.controller;

import com.nexus.entity.Document;
import com.nexus.entity.FileType;
import com.nexus.exception.DocumentNotFoundException;
import com.nexus.pdf.PageSearchService;
import com.nexus.pdf.PdfPageService;
import com.nexus.repository.DocumentRepository;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;

@RestController
@Tag(name = "PDF content search", description = "Page-level search across all uploaded PDFs; open a PDF at a page")
public class PdfSearchController {

    private final PageSearchService pageSearch;
    private final PdfPageService pdfPages;
    private final DocumentRepository documents;

    private final com.nexus.vault.AuditService audit;

    public PdfSearchController(PageSearchService pageSearch, PdfPageService pdfPages, DocumentRepository documents,
                               com.nexus.vault.AuditService audit) {
        this.audit = audit;
        this.pageSearch = pageSearch;
        this.pdfPages = pdfPages;
        this.documents = documents;
    }

    @GetMapping("/api/pdf-search")
    @Operation(summary = "Search the page text of every indexed PDF",
            description = "Returns PDF filename, exact page number, section heading, the matching paragraph and a "
                    + "relevance score for each page. semantic=true also matches AI-suggested related concepts.")
    public PageSearchService.PageSearchResponse search(@RequestParam("q") String q,
                                                       @RequestParam(name = "limit", defaultValue = "10") int limit,
                                                       @RequestParam(name = "offset", defaultValue = "0") int offset,
                                                       @RequestParam(name = "semantic", defaultValue = "true") boolean semantic) {
        return pageSearch.search(q, limit, offset, semantic);
    }

    @GetMapping("/api/pdf-search/status")
    @Operation(summary = "Page indexing progress: pages indexed, OCR pending, PDFs that need re-uploading")
    public Map<String, Object> status() {
        return pdfPages.status();
    }

    @GetMapping("/api/documents/{id}/view")
    @Operation(summary = "Open the original PDF inline in the browser (append #page=N to jump to a page)")
    public ResponseEntity<Resource> view(@PathVariable long id) {
        Document document = documents.findById(id).orElseThrow(() -> new DocumentNotFoundException(id));
        if (!com.nexus.vault.Scope.current().matches(document)) {
            throw new DocumentNotFoundException(id);
        }
        if (document.getFileType() != FileType.PDF) {
            throw new DocumentNotFoundException(id);
        }
        byte[] bytes = pdfPages.original(id).orElseThrow(() -> new DocumentNotFoundException(id));
        if (document.getWorkspaceId() != null) {
            audit.record("VIEW", id, document.getOriginalFilename());
        }
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_PDF)
                .cacheControl(document.getWorkspaceId() != null ? CacheControl.noStore()
                        : CacheControl.maxAge(Duration.ofHours(1)).cachePrivate())
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.inline()
                        .filename(document.getOriginalFilename(), StandardCharsets.UTF_8).build().toString())
                .body(new ByteArrayResource(bytes));
    }
}
