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
                             String standaloneQuery,
                             /** Evidence meter: support for each sentence of the answer. */
                             java.util.List<ClaimDto> claims,
                             /** True when the question spans many documents (compare / all / across). */
                             boolean multiDocument,
                             /** True when the answer was built without any AI service (private mode). */
                             boolean privateMode,
                             /** Number of distinct documents the evidence came from. */
                             int documentsConsulted,
                             /** Class pulse: topics of this question that the user's class often struggles with. */
                             java.util.List<String> classStruggles) {
}
