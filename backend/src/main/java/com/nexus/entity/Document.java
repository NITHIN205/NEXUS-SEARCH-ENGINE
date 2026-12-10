package com.nexus.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;

/** An uploaded document. The extracted text lives in {@link DocumentContent}. */
@Entity
@Table(name = "documents")
public class Document {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 512)
    private String title;

    @Column(name = "original_filename", nullable = false, length = 512)
    private String originalFilename;

    @Enumerated(EnumType.STRING)
    @Column(name = "file_type", nullable = false, length = 10)
    private FileType fileType;

    @Column(name = "content_type")
    private String contentType;

    @Column(name = "file_size", nullable = false)
    private long fileSize;

    @Column(name = "storage_path", nullable = false, length = 1024)
    private String storagePath;

    @Column(nullable = false, length = 64)
    private String checksum;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private DocumentStatus status = DocumentStatus.PENDING;

    @Column(name = "error_message", length = 2000)
    private String errorMessage;

    @Column(name = "token_count", nullable = false)
    private int tokenCount;

    @Column(name = "unique_terms", nullable = false)
    private int uniqueTerms;

    @Column(name = "uploaded_at", nullable = false)
    private Instant uploadedAt;

    @Column(name = "indexed_at")
    private Instant indexedAt;

    /** Private workspace this document belongs to; null = public library. */
    @Column(name = "workspace_id")
    private Long workspaceId;

    /** Whether the stored original file is encrypted at rest (private workspaces). */
    @Column(name = "encrypted", nullable = false)
    private boolean encrypted;

    public Long getWorkspaceId() {
        return workspaceId;
    }

    public void setWorkspaceId(Long workspaceId) {
        this.workspaceId = workspaceId;
    }

    public boolean isEncrypted() {
        return encrypted;
    }

    public void setEncrypted(boolean encrypted) {
        this.encrypted = encrypted;
    }

    protected Document() {
    }

    public Document(String title, String originalFilename, FileType fileType, String contentType,
                    long fileSize, String storagePath, String checksum) {
        this.title = title;
        this.originalFilename = originalFilename;
        this.fileType = fileType;
        this.contentType = contentType;
        this.fileSize = fileSize;
        this.storagePath = storagePath;
        this.checksum = checksum;
        this.uploadedAt = Instant.now();
    }

    public void markIndexing() {
        this.status = DocumentStatus.INDEXING;
        this.errorMessage = null;
    }

    public void markIndexed(int tokenCount, int uniqueTerms, Instant when) {
        this.status = DocumentStatus.INDEXED;
        this.tokenCount = tokenCount;
        this.uniqueTerms = uniqueTerms;
        this.indexedAt = when;
        this.errorMessage = null;
    }

    public void markFailed(String message) {
        this.status = DocumentStatus.FAILED;
        this.tokenCount = 0;
        this.uniqueTerms = 0;
        this.indexedAt = null;
        this.errorMessage = message == null ? "Unknown error" : (message.length() > 2000 ? message.substring(0, 2000) : message);
    }

    public void setTitle(String title) {
        this.title = title;
    }

    public Long getId() {
        return id;
    }

    public String getTitle() {
        return title;
    }

    public String getOriginalFilename() {
        return originalFilename;
    }

    public FileType getFileType() {
        return fileType;
    }

    public String getContentType() {
        return contentType;
    }

    public long getFileSize() {
        return fileSize;
    }

    public String getStoragePath() {
        return storagePath;
    }

    public String getChecksum() {
        return checksum;
    }

    public DocumentStatus getStatus() {
        return status;
    }

    public String getErrorMessage() {
        return errorMessage;
    }

    public int getTokenCount() {
        return tokenCount;
    }

    public int getUniqueTerms() {
        return uniqueTerms;
    }

    public Instant getUploadedAt() {
        return uploadedAt;
    }

    public Instant getIndexedAt() {
        return indexedAt;
    }
}
