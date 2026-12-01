package com.nexus.exception;

import org.springframework.http.HttpStatus;

/** Base class for domain errors that map onto a specific HTTP status. */
public class NexusException extends RuntimeException {

    private final HttpStatus status;
    private final String error;

    public NexusException(HttpStatus status, String error, String message) {
        super(message);
        this.status = status;
        this.error = error;
    }

    public NexusException(HttpStatus status, String error, String message, Throwable cause) {
        super(message, cause);
        this.status = status;
        this.error = error;
    }

    public HttpStatus getStatus() {
        return status;
    }

    public String getError() {
        return error;
    }
}
