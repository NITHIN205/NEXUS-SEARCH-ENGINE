package com.nexus.vault;

import com.nexus.exception.NexusException;
import org.springframework.http.HttpStatus;

public class VaultException extends NexusException {
    public VaultException(HttpStatus status, String error, String message) {
        super(status, error, message);
    }

    static VaultException unauthorized(String message) {
        return new VaultException(HttpStatus.UNAUTHORIZED, "NOT_SIGNED_IN", message);
    }

    static VaultException forbidden(String message) {
        return new VaultException(HttpStatus.FORBIDDEN, "NO_ACCESS", message);
    }
}
