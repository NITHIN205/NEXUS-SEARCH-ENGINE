package com.nexus.research;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class ResearchCitationTest {

    @Test
    void invalidCitationsAreRemovedAndRealOnesCounted() {
        ResearchService.CheckedReport r = ResearchService.checkCitations("A key is unique [1][7]. Joins combine tables [3]. Bad [0].", 4);
        assertThat(r.text()).isEqualTo("A key is unique [1]. Joins combine tables [3]. Bad .");
        assertThat(r.cited()).containsExactly(1, 3);
        assertThat(r.removed()).isEqualTo(2);
    }
}
