package com.nexus.search;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class MeaningFusionTest {

    @Test
    void meaningOnlyMatchesAreKeptAndSharedMatchesRise() {
        SearchOutcome literal = new SearchOutcome(List.of("stop", "thread"), 2, List.of(
                new ScoredDocument(1, 5.0, List.of("thread")),
                new ScoredDocument(2, 4.0, List.of("stop"))));
        SearchOutcome meaning = new SearchOutcome(List.of("stop", "thread", "interrupt"), 2, List.of(
                new ScoredDocument(3, 9.0, List.of("interrupt")),
                new ScoredDocument(2, 6.0, List.of("interrupt", "stop"))));
        SearchOutcome fused = MeaningFusion.fuse(literal, meaning, 10);
        assertThat(fused.results()).extracting(ScoredDocument::documentId).containsExactly(2L, 1L, 3L);
        assertThat(fused.queryTerms()).contains("interrupt");
        assertThat(fused.results().get(0).matchedTerms()).contains("stop", "interrupt");
        assertThat(fused.totalMatches()).isEqualTo(3);
    }
}
