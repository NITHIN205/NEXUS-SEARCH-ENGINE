package com.nexus.insights;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class DiscoverySimilarityTest {
    @Test
    void sameConceptNamedDifferentlyMatches() {
        assertThat(DiscoveryService.similar("overrid", "method overrid")).isTrue();
        assertThat(DiscoveryService.similar("databas load", "databas load")).isTrue();
        assertThat(DiscoveryService.similar("load queri", "databas load")).isFalse();
        assertThat(DiscoveryService.similar("polymorph", "string")).isFalse();
        assertThat(DiscoveryService.similar("normal form primari kei", "primari kei")).isTrue();
        assertThat(DiscoveryService.similar("full function depend", "databas load")).isFalse();
    }
}
