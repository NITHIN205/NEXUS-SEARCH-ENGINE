package com.nexus.exception;

import org.springframework.http.HttpStatus;

public class DocumentNotFoundException extends NexusException {
    public DocumentNotFoundException(long id) {
        super(HttpStatus.NOT_FOUND, "DOCUMENT_NOT_FOUND", "Document " + id + " does not exist.");
    }
}
