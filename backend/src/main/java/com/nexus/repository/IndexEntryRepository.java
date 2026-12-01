package com.nexus.repository;

import com.nexus.entity.IndexEntry;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface IndexEntryRepository extends JpaRepository<IndexEntry, Long> {

    /** The most frequent terms of a document. */
    List<IndexEntry> findTop15ByDocumentIdOrderByTermFrequencyDescTermAsc(Long documentId);

    long countByDocumentId(Long documentId);
}
