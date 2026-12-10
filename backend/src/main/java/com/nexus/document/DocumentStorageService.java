package com.nexus.document;

import com.nexus.config.NexusProperties;
import com.nexus.entity.FileType;
import com.nexus.exception.StorageException;
import jakarta.annotation.PostConstruct;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardOpenOption;
import java.util.UUID;

/** Keeps original uploads on the local filesystem under a configurable directory. */
@Service
public class DocumentStorageService {

    private static final Logger log = LoggerFactory.getLogger(DocumentStorageService.class);

    private final Path root;
    private final com.nexus.vault.VaultCrypto crypto;

    public DocumentStorageService(NexusProperties properties, com.nexus.vault.VaultCrypto crypto) {
        this.root = Paths.get(properties.getStorage().getDirectory()).toAbsolutePath().normalize();
        this.crypto = crypto;
    }

    @PostConstruct
    void init() {
        try {
            Files.createDirectories(root);
            log.info("Document storage directory: {}", root);
        } catch (IOException e) {
            throw new StorageException("Cannot create storage directory " + root, e);
        }
    }

    /** Stores the bytes under a generated name and returns the path relative to the storage root. */
    public String store(byte[] bytes, FileType type) {
        return store(bytes, type, false);
    }

    /** Stores the bytes, encrypted at rest (AES-256-GCM) when {@code encrypt} is true. */
    public String store(byte[] bytes, FileType type, boolean encrypt) {
        if (encrypt) {
            bytes = crypto.seal(bytes);
        }
        String name = UUID.randomUUID() + "." + type.extension();
        try {
            Files.write(resolve(name), bytes, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
            return name;
        } catch (IOException e) {
            throw new StorageException("Could not store the uploaded file.", e);
        }
    }

    public boolean exists(String relativePath) {
        return Files.isRegularFile(resolve(relativePath));
    }

    public byte[] read(String relativePath) {
        try {
            return crypto.open(Files.readAllBytes(resolve(relativePath)));
        } catch (IOException e) {
            throw new StorageException("Could not read stored file " + relativePath, e);
        }
    }

    public Path path(String relativePath) {
        return resolve(relativePath);
    }

    /** Best-effort removal; a missing file is not an error. */
    public void delete(String relativePath) {
        try {
            Files.deleteIfExists(resolve(relativePath));
        } catch (IOException e) {
            log.warn("Could not delete stored file {}: {}", relativePath, e.getMessage());
        }
    }

    private Path resolve(String relativePath) {
        Path resolved = root.resolve(relativePath).normalize();
        if (!resolved.startsWith(root)) {
            throw new StorageException("Invalid storage path: " + relativePath, null);
        }
        return resolved;
    }
}
