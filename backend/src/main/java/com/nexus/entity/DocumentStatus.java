package com.nexus.entity;

public enum DocumentStatus {
    /** Stored, not processed yet. */
    PENDING,
    /** Text extraction / indexing in progress. */
    INDEXING,
    /** Present in the inverted index and searchable. */
    INDEXED,
    /** Extraction or indexing failed; see the error message. */
    FAILED
}
