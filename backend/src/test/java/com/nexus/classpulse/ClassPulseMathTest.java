package com.nexus.classpulse;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

class ClassPulseMathTest {

    @Test
    void noiseIsRemovedFromSimulatedClassReports() {
        // 400 students; 30% truly struggle with "deadlock". Each sends one topic with randomized response.
        Random rnd = new Random(7);
        List<String> candidates = new ArrayList<>();
        for (int i = 0; i < ClassPulseService.CANDIDATES; i++) candidates.add("word" + i);
        candidates.set(0, "deadlock");
        Map<String, Long> counts = new HashMap<>();
        int students = 400;
        for (int s = 0; s < students; s++) {
            String truth = s < 120 ? "deadlock" : candidates.get(1 + rnd.nextInt(10));
            String sent = rnd.nextDouble() < ClassPulseService.KEEP ? truth : candidates.get(rnd.nextInt(candidates.size()));
            counts.merge(sent, 1L, Long::sum);
        }
        double est = ClassPulseService.estimate(counts.get("deadlock"), students);
        assertThat(est / students).isCloseTo(0.30, within(0.06));
    }

    @Test
    void classCodesAreStoredOnlyAsCaseInsensitiveHashes() {
        assertThat(ClassPulseService.hash("CSE-3A")).isEqualTo(ClassPulseService.hash(" cse-3a "));
        assertThat(ClassPulseService.hash("CSE-3A")).hasSize(64).doesNotContain("cse");
    }
}
