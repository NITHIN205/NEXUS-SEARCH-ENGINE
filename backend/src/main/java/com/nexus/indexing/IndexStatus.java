package com.nexus.indexing;

public enum IndexStatus {
    /** Loading postings from the database after startup. */
    INITIALIZING,
    /** Index is consistent with the database and serving queries. */
    READY,
    /** A full rebuild is running; queries are served from the previous index. */
    REBUILDING,
    /** Loading or rebuilding failed; see the last error. */
    ERROR
}
