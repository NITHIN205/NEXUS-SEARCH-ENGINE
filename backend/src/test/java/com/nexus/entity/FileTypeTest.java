package com.nexus.entity;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class FileTypeTest {

    @Test
    @DisplayName("Resolves supported extensions case-insensitively")
    void extensions() {
        assertEquals(Optional.of(FileType.PDF), FileType.fromFilename("Report.PDF"));
        assertEquals(Optional.of(FileType.DOCX), FileType.fromFilename("notes.v2.docx"));
        assertEquals(Optional.of(FileType.TXT), FileType.fromFilename("a.txt"));
        assertTrue(FileType.fromFilename("image.png").isEmpty());
        assertTrue(FileType.fromFilename("noextension").isEmpty());
        assertTrue(FileType.fromFilename("trailingdot.").isEmpty());
    }

    @Test
    @DisplayName("Checks detected media types against the claimed format")
    void detectedTypes() {
        assertTrue(FileType.TXT.acceptsDetectedType("text/plain; charset=UTF-8"));
        assertTrue(FileType.PDF.acceptsDetectedType("application/pdf"));
        assertTrue(FileType.DOCX.acceptsDetectedType("application/x-tika-ooxml"));
        assertFalse(FileType.PDF.acceptsDetectedType("image/png"));
        assertFalse(FileType.TXT.acceptsDetectedType("application/octet-stream"));
    }
}
