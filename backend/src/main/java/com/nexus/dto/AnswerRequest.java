package com.nexus.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.util.List;

public record AnswerRequest(
        @Schema(example = "What is polymorphism in Java?")
        @NotBlank(message = "Question must not be empty.")
        @Size(max = 500, message = "Question must be at most 500 characters.")
        String query,

        @Schema(example = "BM25", description = "Retrieval ranking: BM25 or TF-IDF. Anything else uses BM25.")
        String algorithm,

        @Schema(example = "5", minimum = "1", maximum = "10")
        @Min(value = 1, message = "Sources must be at least 1.")
        @Max(value = 10, message = "Sources must be at most 10.")
        Integer sources,

        @Schema(description = "true for a fresh, differently worded answer (Regenerate).")
        Boolean regenerate,

        @Schema(description = "Earlier questions and answers of this conversation, oldest first (for follow-ups).")
        @Size(max = 10, message = "At most 10 earlier turns.")
        List<Turn> history) {

    /** One earlier exchange in a conversation. */
    public record Turn(String question, String answer) {
    }
}
