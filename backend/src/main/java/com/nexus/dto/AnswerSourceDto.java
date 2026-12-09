package com.nexus.dto;

/** A retrieved document passage the answer may cite as [index]. */
public record AnswerSourceDto(int index,
                              long documentId,
                              String title,
                              String fileType,
                              double score,
                              String passage,
                              boolean cited) {
}
