package com.nexus.service;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class AnswerServiceCitationTest {

    @Test
    void normalisesGroupedCitationsAndDropsUnknownSources() {
        String cleaned = AnswerService.cleanCitations("Java is OOP [1, 2]. Also fast [7]. Done [3].", 3);
        assertThat(cleaned).isEqualTo("Java is OOP [1][2]. Also fast . Done [3].");
        assertThat(AnswerService.citedIndexes(cleaned)).containsExactly(1, 2, 3);
    }

    @Test
    void noCitationsMeansNothingCited() {
        assertThat(AnswerService.citedIndexes(AnswerService.NOT_FOUND)).isEmpty();
    }
}
