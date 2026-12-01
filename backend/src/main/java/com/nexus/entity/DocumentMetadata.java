package com.nexus.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.Table;

/** Key/value metadata extracted from a document (author, page count, encoding, ...). */
@Entity
@Table(name = "document_metadata")
public class DocumentMetadata {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "document_id", nullable = false)
    private Document document;

    @Column(name = "meta_key", nullable = false, length = 128)
    private String key;

    @Column(name = "meta_value", nullable = false, length = 2000)
    private String value;

    protected DocumentMetadata() {
    }

    public DocumentMetadata(Document document, String key, String value) {
        this.document = document;
        this.key = key;
        this.value = value.length() > 2000 ? value.substring(0, 2000) : value;
    }

    public Long getId() {
        return id;
    }

    public Document getDocument() {
        return document;
    }

    public String getKey() {
        return key;
    }

    public String getValue() {
        return value;
    }
}
