package com.nexus.dto;

import java.util.List;
import java.util.Map;

/**
 * @param inIndex        whether the document is currently present in the in-memory inverted index
 * @param contentPreview first characters of the extracted text
 * @param contentLength  total characters of extracted text
 * @param topTerms       most frequent index terms of the document (from the persisted postings)
 */
public record DocumentDetailDto(DocumentSummaryDto document,
                                String checksum,
                                boolean inIndex,
                                Map<String, String> metadata,
                                List<TermFrequencyDto> topTerms,
                                String contentPreview,
                                int contentLength) {

    public record TermFrequencyDto(String term, int frequency) {
    }
}
