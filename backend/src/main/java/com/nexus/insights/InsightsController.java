package com.nexus.insights;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/insights")
@Tag(name = "NEXUS Insights", description = "Quiz me, Compare two documents, Contradiction finder")
public class InsightsController {

    private final InsightsService insights;
    private final DiscoveryService discovery;

    public InsightsController(InsightsService insights, DiscoveryService discovery) {
        this.insights = insights;
        this.discovery = discovery;
    }

    @PostMapping("/discover")
    @Operation(summary = "Discovery engine: new hypotheses by chaining verified links from different documents")
    public InsightDtos.DiscoveryResponse discover(@Valid @RequestBody InsightDtos.DiscoveryRequest request) {
        return discovery.discover(request);
    }

    @PostMapping("/quiz")
    @Operation(summary = "Exam questions generated from your documents; every answer links to its page")
    public InsightDtos.QuizResponse quiz(@Valid @RequestBody InsightDtos.QuizRequest request) {
        return insights.quiz(request);
    }

    @PostMapping("/compare")
    @Operation(summary = "How two documents treat a topic: shared points, unique points and differences")
    public InsightDtos.CompareResponse compare(@Valid @RequestBody InsightDtos.CompareRequest request) {
        return insights.compare(request);
    }

    @PostMapping("/contradictions")
    @Operation(summary = "Statements in different documents that conflict with each other, with both pages")
    public InsightDtos.ContradictionResponse contradictions(@Valid @RequestBody InsightDtos.ContradictionRequest request) {
        return insights.contradictions(request);
    }
}
