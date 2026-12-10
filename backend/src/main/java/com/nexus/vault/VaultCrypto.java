package com.nexus.vault;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;

/**
 * AES-256-GCM encryption of private documents' original files at rest. Encrypted blobs start with a
 * magic header, so {@link #open(byte[])} transparently returns plain (public, older) files unchanged.
 * The key comes from VAULT_MASTER_KEY (base64, 32 bytes); without it a random key is generated once and
 * kept in the database.
 */
@Component
public class VaultCrypto {

    private static final Logger log = LoggerFactory.getLogger(VaultCrypto.class);
    private static final byte[] MAGIC = "NXV1".getBytes(StandardCharsets.US_ASCII);
    private static final int IV = 12;

    private final JdbcTemplate jdbc;
    private final String configuredKey;
    private final SecureRandom random = new SecureRandom();
    private volatile SecretKeySpec key;

    public VaultCrypto(JdbcTemplate jdbc, @Value("${VAULT_MASTER_KEY:}") String configuredKey) {
        this.jdbc = jdbc;
        this.configuredKey = configuredKey;
    }

    private SecretKeySpec key() {
        SecretKeySpec k = key;
        if (k != null) return k;
        synchronized (this) {
            if (key != null) return key;
            byte[] raw = null;
            if (configuredKey != null && !configuredKey.isBlank()) {
                try {
                    raw = Base64.getDecoder().decode(configuredKey.strip());
                } catch (IllegalArgumentException e) {
                    log.warn("VAULT_MASTER_KEY is not valid base64; using the stored key instead.");
                }
                if (raw != null && raw.length != 32) {
                    log.warn("VAULT_MASTER_KEY must be 32 bytes; using the stored key instead.");
                    raw = null;
                }
            }
            if (raw == null) {
                List<byte[]> stored = jdbc.query("SELECT k FROM vault_keys WHERE id = 1", (rs, i) -> rs.getBytes(1));
                if (stored.isEmpty()) {
                    byte[] fresh = new byte[32];
                    random.nextBytes(fresh);
                    jdbc.update("INSERT INTO vault_keys (id, k) VALUES (1, ?) ON CONFLICT (id) DO NOTHING", (Object) fresh);
                    stored = jdbc.query("SELECT k FROM vault_keys WHERE id = 1", (rs, i) -> rs.getBytes(1));
                    log.info("Generated the vault encryption key (set VAULT_MASTER_KEY to keep it outside the database).");
                }
                raw = stored.get(0);
            }
            key = new SecretKeySpec(raw, "AES");
            return key;
        }
    }

    public byte[] seal(byte[] plain) {
        try {
            byte[] iv = new byte[IV];
            random.nextBytes(iv);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key(), new GCMParameterSpec(128, iv));
            byte[] body = c.doFinal(plain);
            byte[] out = new byte[MAGIC.length + IV + body.length];
            System.arraycopy(MAGIC, 0, out, 0, MAGIC.length);
            System.arraycopy(iv, 0, out, MAGIC.length, IV);
            System.arraycopy(body, 0, out, MAGIC.length + IV, body.length);
            return out;
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Could not encrypt the file.", e);
        }
    }

    public static boolean isSealed(byte[] data) {
        return data != null && data.length > MAGIC.length + IV && Arrays.equals(data, 0, MAGIC.length, MAGIC, 0, MAGIC.length);
    }

    /** Decrypts sealed data; returns anything else unchanged. */
    public byte[] open(byte[] data) {
        if (!isSealed(data)) return data;
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, data, MAGIC.length, IV));
            return c.doFinal(data, MAGIC.length + IV, data.length - MAGIC.length - IV);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Could not decrypt the file (wrong or changed vault key).", e);
        }
    }
}
