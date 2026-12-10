package com.nexus.repository;

import com.nexus.entity.Document;
import com.nexus.entity.DocumentStatus;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.List;

public interface DocumentRepository extends JpaRepository<Document, Long> {

    List<Document> findAllByOrderByUploadedAtDesc();

    List<Document> findByStatus(DocumentStatus status);

    java.util.Optional<Document> findFirstByChecksumAndStatusInOrderByIdAsc(String checksum, java.util.Collection<DocumentStatus> statuses);

    /** Duplicate check within one library; a null workspace id means the public library (IS NULL). */
    java.util.Optional<Document> findFirstByChecksumAndStatusInAndWorkspaceIdOrderByIdAsc(String checksum,
            java.util.Collection<DocumentStatus> statuses, Long workspaceId);

    long countByStatus(DocumentStatus status);

    @Query("select max(d.indexedAt) from Document d")
    Instant findLastIndexedAt();

    @Query("select coalesce(sum(d.fileSize), 0) from Document d")
    long totalStorageBytes();
}
