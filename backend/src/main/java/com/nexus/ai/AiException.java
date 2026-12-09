package com.nexus.ai;

import com.nexus.exception.NexusException;
import org.springframework.http.HttpStatus;

/** The answer engine could not produce an answer; search itself is unaffected. */
public class AiException extends NexusException {
    public AiException(HttpStatus status, String error, String message) {
        super(status, error, message);
    }

    public AiException(HttpStatus status, String error, String message, Throwable cause) {
        super(status, error, message, cause);
    }
}
