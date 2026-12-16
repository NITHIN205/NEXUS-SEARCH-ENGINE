package com.nexus.controller;

import com.nexus.dto.DocumentDetailDto;
import com.nexus.dto.DocumentSummaryDto;
import com.nexus.dto.ErrorResponse;
import com.nexus.dto.RebuildResponse;
import com.nexus.dto.UploadResponse;
import com.nexus.service.DocumentService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import java.nio.charset.StandardCharsets;
import java.util.List;

@RestController
@RequestMapping("/api/documents")
@Tag(name = "Documents", description = "Upload, list, inspect and delete documents; rebuild the index")
public class DocumentController {

    private final DocumentService documentService;

    public DocumentController(DocumentService documentService) {
        this.documentService = documentService;
    }

    @GetMapping
    @Operation(summary = "List all documents, newest first")
    public List<DocumentSummaryDto> list() {
        return documentService.list();
    }

    @GetMapping("/exists")
    @Operation(summary = "Check whether a file with this SHA-256 content hash is already indexed (duplicate check before upload)")
    public java.util.Map<String, Object> exists(@org.springframework.web.bind.annotation.RequestParam String checksum) {
        return documentService.findByChecksum(checksum)
                .<java.util.Map<String, Object>>map(d -> java.util.Map.of("exists", true, "document", d))
                .orElseGet(() -> java.util.Map.of("exists", false));
    }

    @GetMapping("/offline-pack")
    @Operation(summary = "Extracted text of the public library's documents, for offline search in the installed app")
    public List<java.util.Map<String, Object>> offlinePack() {
        return documentService.offlinePack();
    }

    @GetMapping("/{id}")
    @Operation(summary = "Document details: metadata, top index terms and a preview of the extracted text")
    @ApiResponse(responseCode = "404", description = "Unknown document",
            content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    public DocumentDetailDto details(@PathVariable long id) {
        return documentService.details(id);
    }

    @GetMapping("/{id}/download")
    @Operation(summary = "Download the original uploaded file")
    public ResponseEntity<Resource> download(@PathVariable long id) {
        DocumentService.StoredFile file = documentService.original(id);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(file.mediaType()))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(file.filename(), StandardCharsets.UTF_8).build().toString())
                .body(file.path() != null ? new FileSystemResource(file.path()) : new org.springframework.core.io.ByteArrayResource(file.bytes()));
    }

    @PostMapping(value = "/upload", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @Operation(summary = "Upload one or more TXT, PDF or DOCX files",
            description = "Each file is validated, stored, text-extracted with Apache Tika and indexed. "
                    + "With a single file, failures return the matching error status; with several files, "
                    + "per-file outcomes are reported in the body.")
    @ApiResponse(responseCode = "201", description = "At least one file was indexed")
    @ApiResponse(responseCode = "413", description = "File too large",
            content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "415", description = "Unsupported file format",
            content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "422", description = "Text could not be extracted or indexed",
            content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    public ResponseEntity<UploadResponse> upload(@RequestParam("files") List<MultipartFile> files) {
        UploadResponse response = documentService.uploadAll(files);
        HttpStatus status = response.uploaded() > 0 ? HttpStatus.CREATED : HttpStatus.UNPROCESSABLE_ENTITY;
        return ResponseEntity.status(status).body(response);
    }

    @DeleteMapping("/{id}")
    @Operation(summary = "Delete a document, its stored file and all of its index postings")
    @ApiResponse(responseCode = "204", description = "Deleted")
    @ApiResponse(responseCode = "404", description = "Unknown document",
            content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    public ResponseEntity<Void> delete(@PathVariable long id) {
        documentService.delete(id);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/rebuild-index")
    @Operation(summary = "Rebuild the inverted index from the stored original documents")
    @ApiResponse(responseCode = "409", description = "Index busy",
            content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    public RebuildResponse rebuildIndex() {
        return documentService.rebuildIndex();
    }
}
