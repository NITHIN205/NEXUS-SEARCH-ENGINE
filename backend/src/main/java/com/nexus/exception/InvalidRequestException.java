package com.nexus.exception;

import org.springframework.http.HttpStatus;

/** Bad input: empty query, unknown algorithm, empty file, ... */
public class InvalidRequestException extends NexusException {
    public InvalidRequestException(String message) {
        super(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", message);
    }
}
