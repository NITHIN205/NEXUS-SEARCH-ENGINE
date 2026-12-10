package com.nexus.vault;

import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.Base64;

import static org.assertj.core.api.Assertions.assertThat;

class VaultSecurityTest {

    @Test
    void passwordHashVerifiesOnlyTheRightPassword() {
        String h = PasswordHasher.hash("correct horse battery");
        assertThat(h).startsWith("pbkdf2$");
        assertThat(PasswordHasher.verify("correct horse battery", h)).isTrue();
        assertThat(PasswordHasher.verify("wrong", h)).isFalse();
    }

    @Test
    void encryptionRoundTripsAndPlainFilesPassThrough() {
        byte[] key = new byte[32];
        key[0] = 7;
        VaultCrypto crypto = new VaultCrypto(null, Base64.getEncoder().encodeToString(key));
        byte[] plain = "%PDF-1.7 secret notes".getBytes(StandardCharsets.UTF_8);
        byte[] sealed = crypto.seal(plain);
        assertThat(VaultCrypto.isSealed(sealed)).isTrue();
        assertThat(new String(sealed, StandardCharsets.ISO_8859_1)).doesNotContain("secret");
        assertThat(crypto.open(sealed)).isEqualTo(plain);
        assertThat(crypto.open(plain)).isSameAs(plain); // older public files are not encrypted
    }
}
