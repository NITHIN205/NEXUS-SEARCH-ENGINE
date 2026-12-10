package com.nexus.insights;

import jakarta.validation.constraints.Size;

import java.util.List;

public final class InsightDtos {
    private InsightDtos() {
    }

    /** A cited piece of a document: exact page when known. */
    public record SourceRef(int n, long documentId, String title, String filename, Integer page, String passage) {
    }

    public record QuizRequest(List<Long> documentIds, @Size(max = 200) String topic, Integer count) {
    }

    public record QuizQuestion(String question, List<String> options, int answer, String explanation,
                               String quote, SourceRef source, String kind) {
    }

    public record QuizResponse(List<QuizQuestion> questions, List<SourceRef> sources, boolean privateMode, String model) {
    }

    public record CompareRequest(long documentA, long documentB, @Size(max = 200) String topic) {
    }

    public record Point(String text, List<Integer> sources) {
    }

    public record Difference(String aspect, String a, String b, List<Integer> sources) {
    }

    public record CompareResponse(String topic, String titleA, String titleB, String summary, List<Point> both,
                                  List<Point> onlyA, List<Point> onlyB, List<Difference> differences,
                                  List<SourceRef> sources, boolean privateMode, String model) {
    }

    public record ContradictionRequest(@Size(max = 200) String topic, List<Long> documentIds) {
    }

    public record Claim(String quote, SourceRef source) {
    }

    public record Contradiction(String about, Claim a, Claim b, String explanation, String severity) {
    }

    public record ContradictionResponse(String topic, List<Contradiction> contradictions, List<Point> agreements,
                                        int documentsChecked, List<SourceRef> sources, String model) {
    }

    // ---------------------------------------------------------------- discovery engine

    public record DiscoveryRequest(@Size(max = 200) String topic, List<Long> documentIds) {
    }

    /** One verified link found in a document: "from" relation "to", proven by an exact quote. */
    public record Link(String from, String relation, String to, String quote, SourceRef source) {
    }

    /** A new idea: two links from different documents chained through a shared concept. */
    public record Hypothesis(String statement, String reasoning, String plausibility, String howToTest,
                             String novelty, String bridge, Link first, Link second) {
    }

    public record DiscoveryResponse(String topic, List<Hypothesis> hypotheses, List<Link> links,
                                    int documentsRead, List<SourceRef> sources, String model) {
    }
}
