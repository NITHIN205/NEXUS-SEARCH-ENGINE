package com.nexus.dto;

/**
 * A retrieved passage the answer may cite as [index]. For PDFs it carries the exact page, and
 * {@code highlightStart}/{@code highlightEnd} mark the most relevant sentence inside {@code passage}.
 */
public record AnswerSourceDto(int index,
                              long documentId,
                              String title,
                              String fileType,
                              double score,
                              String passage,
                              boolean cited,
                              String filename,
                              Integer page,
                              int highlightStart,
                              int highlightEnd) {

    public AnswerSourceDto withCited(boolean c) {
        return new AnswerSourceDto(index, documentId, title, fileType, score, passage, c, filename, page,
                highlightStart, highlightEnd);
    }
}
