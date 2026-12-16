package com.nexus.entity;

import java.util.Locale;
import java.util.Optional;

/** Supported upload formats and the media types Tika may report for them. */
public enum FileType {
    TXT("txt", "text/plain"),
    PDF("pdf", "application/pdf"),
    DOCX("docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
    /* Images: the text in them is read with Tesseract OCR. */
    PNG("png", "image/png"),
    JPG("jpg", "image/jpeg"),
    JPEG("jpeg", "image/jpeg"),
    WEBP("webp", "image/webp");

    private final String extension;
    private final String mediaType;

    FileType(String extension, String mediaType) {
        this.extension = extension;
        this.mediaType = mediaType;
    }

    public String extension() {
        return extension;
    }

    public String mediaType() {
        return mediaType;
    }

    public static Optional<FileType> fromFilename(String filename) {
        if (filename == null) return Optional.empty();
        int dot = filename.lastIndexOf('.');
        if (dot < 0 || dot == filename.length() - 1) return Optional.empty();
        String ext = filename.substring(dot + 1).toLowerCase(Locale.ROOT);
        for (FileType type : values()) {
            if (type.extension.equals(ext)) return Optional.of(type);
        }
        return Optional.empty();
    }

    /** Whether a media type detected from the file's bytes is consistent with this format. */
    public boolean acceptsDetectedType(String detected) {
        if (detected == null) return false;
        String base = detected.toLowerCase(Locale.ROOT);
        int semicolon = base.indexOf(';');
        if (semicolon >= 0) base = base.substring(0, semicolon).trim();
        return switch (this) {
            case TXT -> base.startsWith("text/");
            case PDF -> base.equals("application/pdf");
            case DOCX -> base.equals(mediaType) || base.equals("application/x-tika-ooxml");
            case PNG, JPG, JPEG, WEBP -> base.equals(mediaType);
        };
    }

    /** Photos and screenshots, whose text is read with OCR instead of a text parser. */
    public boolean isImage() {
        return this == PNG || this == JPG || this == JPEG || this == WEBP;
    }

    public static String supportedList() {
        return ".txt, .pdf, .docx, .png, .jpg, .jpeg, .webp";
    }
}
