package com.nexus.absence;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.util.Base64;
import java.util.List;

/**
 * The Ed25519 key that signs certificates of absence. Created once, on first use, and kept in the database
 * so certificates stay verifiable across restarts and redeploys. If the database is reset, a new key is
 * made and older certificates will show as signed by an unknown key.
 */
@Component
public class AbsenceKeyStore {

    private static final Logger log = LoggerFactory.getLogger(AbsenceKeyStore.class);

    private final JdbcTemplate jdbc;
    private volatile KeyPair keys;

    public AbsenceKeyStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public KeyPair keys() {
        KeyPair k = keys;
        if (k != null) return k;
        synchronized (this) {
            if (keys == null) keys = loadOrCreate();
            return keys;
        }
    }

    public String keyId() {
        return AbsenceCertificates.keyId(keys().getPublic());
    }

    private KeyPair loadOrCreate() {
        KeyPair stored = load();
        if (stored != null) return stored;
        KeyPair fresh = AbsenceCertificates.generateKeyPair();
        Base64.Encoder b64 = Base64.getEncoder();
        // Another instance may have created the key at the same moment: keep whichever row was written first.
        jdbc.update("""
                        INSERT INTO absence_signing_keys (id, algorithm, key_id, public_key, private_key)
                        VALUES (1, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING""",
                AbsenceCertificates.ALGORITHM, AbsenceCertificates.keyId(fresh.getPublic()),
                b64.encodeToString(fresh.getPublic().getEncoded()), b64.encodeToString(fresh.getPrivate().getEncoded()));
        KeyPair result = load();
        if (result == null) throw new IllegalStateException("Could not store the certificate signing key.");
        log.info("Certificate signing key ready (key id {})", AbsenceCertificates.keyId(result.getPublic()));
        return result;
    }

    private KeyPair load() {
        List<KeyPair> rows = jdbc.query("SELECT public_key, private_key FROM absence_signing_keys WHERE id = 1", (rs, i) -> {
            try {
                return AbsenceCertificates.keyPairFromEncoded(rs.getString(1), rs.getString(2));
            } catch (GeneralSecurityException e) {
                throw new IllegalStateException("The stored certificate signing key cannot be read: " + e.getMessage(), e);
            }
        });
        return rows.isEmpty() ? null : rows.get(0);
    }
}
