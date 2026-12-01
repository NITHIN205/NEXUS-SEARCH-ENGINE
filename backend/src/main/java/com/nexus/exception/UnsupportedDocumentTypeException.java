package com.nexus.exception;

import org.springframework.http.HttpStatus;

public class UnsupportedDocumentTypeException extends NexusException {
    public UnsupportedDocumentTypeException(String message) {
        super(HttpStatus.UNSUPPORTED_MEDIA_TYPE, "UNSUPPORTED_DOCUMENT_TYPE", message);
    }
}
