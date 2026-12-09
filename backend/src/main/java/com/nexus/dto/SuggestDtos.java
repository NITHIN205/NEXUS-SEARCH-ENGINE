package com.nexus.dto;

import java.util.List;

/** Request/response records for the search-suggestion endpoints. */
public final class SuggestDtos {

    private SuggestDtos() {
    }

    public record CompletionResponse(String query, List<String> completions) {
    }

    public record PredictRequest(String query) {
    }

    public record PredictResponse(String query, List<String> predictions, String model) {
    }

    public record RelatedRequest(String query) {
    }

    public record RelatedResponse(String query, List<String> relatedQuestions, List<String> alternativeTerms,
                                  String didYouMean, String model) {
    }
}
