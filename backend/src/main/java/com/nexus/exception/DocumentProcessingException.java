package com.nexus.exception;

import org.springframework.http.HttpStatus;

/** Text could not be extracted, or the extracted text contains nothing indexable. */
public class DocumentProcessingException extends NexusException {
    public DocumentProcessingException(String message) {
        super(HttpStatus.UNPROCESSABLE_ENTITY, "DOCUMENT_PROCESSING_FAILED", message);
    }

    public DocumentProcessingException(String message, Throwable cause) {
        super(HttpStatus.UNPROCESSABLE_ENTITY, "DOCUMENT_PROCESSING_FAILED", message, cause);
    }
}
