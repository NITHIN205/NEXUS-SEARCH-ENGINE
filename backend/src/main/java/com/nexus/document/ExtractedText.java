package com.nexus.document;

import java.util.Map;

/**
 * @param text      plain text extracted from the document
 * @param title     title found in the document's own metadata, or null
 * @param mediaType media type detected by Tika
 * @param metadata  selected, display-friendly metadata
 */
public record ExtractedText(String text, String title, String mediaType, Map<String, String> metadata) {
}
