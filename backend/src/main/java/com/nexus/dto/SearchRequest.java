package com.nexus.dto;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record SearchRequest(
        @Schema(example = "distributed systems")
        @NotBlank(message = "Search query must not be empty.")
        @Size(max = 500, message = "Search query must be at most 500 characters.")
        String query,

        @Schema(example = "BM25", allowableValues = {"BM25", "TF-IDF", "SEMANTIC"}, defaultValue = "BM25")
        @Pattern(regexp = "(?i)BM25|TF[-_]?IDF|SEMANTIC|HYBRID|MEANING", message = "Algorithm must be BM25, TF-IDF or SEMANTIC.")
        String algorithm,

        @Schema(example = "10", minimum = "1", maximum = "50", defaultValue = "10")
        @Min(value = 1, message = "Limit must be at least 1.")
        @Max(value = 50, message = "Limit must be at most 50.")
        Integer limit) {
}
