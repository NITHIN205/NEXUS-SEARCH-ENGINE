package com.nexus.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/**
 * A persisted posting of the inverted index. Bulk writes go through JDBC batching
 * ({@code IndexPersistence}); this mapping is used for reads such as per-document top terms.
 */
@Entity
@Table(name = "index_entries")
public class IndexEntry {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, length = 64)
    private String term;

    @Column(name = "document_id", nullable = false)
    private Long documentId;

    @Column(name = "term_frequency", nullable = false)
    private int termFrequency;

    /** Comma-separated word positions, ascending. */
    @Column(nullable = false, columnDefinition = "text")
    private String positions;

    protected IndexEntry() {
    }

    public Long getId() {
        return id;
    }

    public String getTerm() {
        return term;
    }

    public Long getDocumentId() {
        return documentId;
    }

    public int getTermFrequency() {
        return termFrequency;
    }

    public String getPositions() {
        return positions;
    }
}
