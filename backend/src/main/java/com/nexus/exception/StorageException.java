package com.nexus.exception;

import org.springframework.http.HttpStatus;

public class StorageException extends NexusException {
    public StorageException(String message, Throwable cause) {
        super(HttpStatus.INTERNAL_SERVER_ERROR, "STORAGE_ERROR", message, cause);
    }
}
