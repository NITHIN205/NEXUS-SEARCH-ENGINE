package com.nexus.controller;

import com.nexus.dto.ErrorResponse;
import com.nexus.dto.SearchRequest;
import com.nexus.dto.SearchResponse;
import com.nexus.dto.SearchHistoryEntryDto;
import com.nexus.service.SearchAnalyticsService;
import com.nexus.service.SearchService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/search")
@Tag(name = "Search", description = "Ranked retrieval over the inverted index")
public class SearchController {

    private final SearchService searchService;
    private final SearchAnalyticsService analyticsService;

    public SearchController(SearchService searchService, SearchAnalyticsService analyticsService) {
        this.searchService = searchService;
        this.analyticsService = analyticsService;
    }

    @GetMapping("/history")
    @Operation(summary = "Search history, newest first",
            description = "Every executed search as recorded in the search_history table. limit is clamped to 1..200.")
    public List<SearchHistoryEntryDto> history(@RequestParam(defaultValue = "50") int limit) {
        return analyticsService.history(limit);
    }

    @PostMapping
    @Operation(summary = "Search indexed documents",
            description = "Analyzes the query with the indexing pipeline (normalize, tokenize, stop words, Porter stem) "
                    + "and ranks matching documents with BM25 (k1, b configurable) or TF-IDF.")
    @ApiResponse(responseCode = "200", description = "Ranked results (possibly empty)")
    @ApiResponse(responseCode = "400", description = "Empty query, bad algorithm or limit",
            content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "503", description = "Index or database unavailable",
            content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    public SearchResponse search(@Valid @RequestBody SearchRequest request) {
        return searchService.search(request);
    }
}
