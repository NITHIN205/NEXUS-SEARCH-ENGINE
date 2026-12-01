package com.nexus.dto;

import java.time.Instant;
import java.util.List;

/** Uniform error body returned by every endpoint. */
public record ErrorResponse(Instant timestamp, int status, String error, String message, String path,
                            List<String> details) {

    public static ErrorResponse of(int status, String error, String message, String path, List<String> details) {
        return new ErrorResponse(Instant.now(), status, error, message, path, details == null ? List.of() : details);
    }
}
