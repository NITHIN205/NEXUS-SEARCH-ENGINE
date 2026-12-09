package com.nexus.controller;

import com.nexus.dto.SuggestDtos.CompletionResponse;
import com.nexus.dto.SuggestDtos.PredictRequest;
import com.nexus.dto.SuggestDtos.PredictResponse;
import com.nexus.dto.SuggestDtos.RelatedRequest;
import com.nexus.dto.SuggestDtos.RelatedResponse;
import com.nexus.service.SuggestionService;
import com.nexus.service.WordCompletionService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/suggest")
@Tag(name = "Search suggestions", description = "Autocomplete and AI search suggestions grounded in the corpus")
public class SuggestionController {

    private final WordCompletionService completions;
    private final SuggestionService suggestions;

    public SuggestionController(WordCompletionService completions, SuggestionService suggestions) {
        this.completions = completions;
        this.suggestions = suggestions;
    }

    @GetMapping("/complete")
    @Operation(summary = "Autocomplete the typed text from words in the indexed documents (no AI)")
    public CompletionResponse complete(@RequestParam(name = "q", defaultValue = "") String q,
                                       @RequestParam(name = "limit", defaultValue = "5") int limit) {
        String query = q.length() > 300 ? q.substring(0, 300) : q;
        return new CompletionResponse(query, completions.complete(query, Math.max(1, Math.min(limit, 10))));
    }

    @PostMapping("/predict")
    @Operation(summary = "AI-predicted full search queries for partially typed text")
    public PredictResponse predict(@RequestBody PredictRequest request) {
        return suggestions.predict(request.query());
    }

    @PostMapping("/related")
    @Operation(summary = "AI related questions, alternative search terms and spelling correction for a query")
    public RelatedResponse related(@RequestBody RelatedRequest request) {
        return suggestions.related(request.query());
    }
}
