package com.nexus.exception;

import org.springframework.http.HttpStatus;

public class IndexingException extends NexusException {
    public IndexingException(HttpStatus status, String message) {
        super(status, "INDEXING_ERROR", message);
    }

    public IndexingException(String message, Throwable cause) {
        super(HttpStatus.INTERNAL_SERVER_ERROR, "INDEXING_ERROR", message, cause);
    }
}
