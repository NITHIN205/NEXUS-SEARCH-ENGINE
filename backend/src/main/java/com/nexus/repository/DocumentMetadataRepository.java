package com.nexus.repository;

import com.nexus.entity.DocumentMetadata;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;

public interface DocumentMetadataRepository extends JpaRepository<DocumentMetadata, Long> {

    @Query("select m from DocumentMetadata m where m.document.id = :documentId order by m.key")
    List<DocumentMetadata> findForDocument(@Param("documentId") Long documentId);

    @Query("select m from DocumentMetadata m join fetch m.document d where d.id in :documentIds")
    List<DocumentMetadata> findForDocuments(@Param("documentIds") Collection<Long> documentIds);

    /** Bulk delete, executed immediately (avoids insert-before-delete flush ordering on re-index). */
    @Modifying
    @Query("delete from DocumentMetadata m where m.document.id = :documentId")
    int deleteForDocument(@Param("documentId") Long documentId);
}
