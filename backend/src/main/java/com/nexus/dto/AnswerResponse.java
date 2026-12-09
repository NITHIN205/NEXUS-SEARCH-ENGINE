package com.nexus.dto;

import java.time.Instant;
import java.util.List;

/**
 * An AI answer synthesised from retrieved passages. Citation markers such as [1] in {@code answer}
 * refer to {@link AnswerSourceDto#index()}.
 */
public record AnswerResponse(String query,
                             String answer,
                             boolean grounded,
                             List<AnswerSourceDto> sources,
                             String model,
                             String algorithm,
                             double retrievalMs,
                             double generationMs,
                             Instant generatedAt,
                             /** For a follow-up: the stand-alone search query used for retrieval; otherwise null. */
                             String standaloneQuery) {
}
