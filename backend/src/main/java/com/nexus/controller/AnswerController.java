package com.nexus.controller;

import com.nexus.dto.AnswerRequest;
import com.nexus.dto.AnswerResponse;
import com.nexus.dto.AnswerStatusDto;
import com.nexus.dto.ErrorResponse;
import com.nexus.service.AnswerService;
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
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/answer")
@Tag(name = "NEXUS AI", description = "Cited answers generated from the indexed documents")
public class AnswerController {

    private final AnswerService answerService;

    public AnswerController(AnswerService answerService) {
        this.answerService = answerService;
    }

    @GetMapping("/status")
    @Operation(summary = "Whether the answer engine is configured")
    public AnswerStatusDto status() {
        return answerService.status();
    }

    @PostMapping
    @Operation(summary = "Answer a question from the indexed documents",
            description = "Retrieves the best passages with BM25 or TF-IDF, then generates one answer that cites "
                    + "them as [n]. Citation numbers refer to sources[].index.")
    @ApiResponse(responseCode = "200", description = "Answer with sources")
    @ApiResponse(responseCode = "400", description = "Empty or invalid question",
            content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "429", description = "AI quota exhausted for now",
            content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    @ApiResponse(responseCode = "503", description = "AI not configured or index loading",
            content = @Content(schema = @Schema(implementation = ErrorResponse.class)))
    public AnswerResponse answer(@Valid @RequestBody AnswerRequest request) {
        return answerService.answer(request);
    }
}
