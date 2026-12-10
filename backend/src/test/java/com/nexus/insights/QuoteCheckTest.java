package com.nexus.insights;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class QuoteCheckTest {
    @Test
    void quotesMustReallyOccurInThePassage() {
        String passage = "Second normal form (2NF) removes partial dependencies on a composite key.";
        assertThat(InsightsService.quoted("removes partial dependencies on a composite key", passage)).isTrue();
        assertThat(InsightsService.quoted("Removes PARTIAL dependencies, on a composite key!", passage)).isTrue();
        assertThat(InsightsService.quoted("removes transitive dependencies", passage)).isFalse();
        assertThat(InsightsService.quoted("2NF", passage)).isFalse(); // too short to prove anything
    }
}
