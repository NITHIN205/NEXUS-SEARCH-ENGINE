package com.nexus.timeline;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nexus.web.WebSearchService;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class TimelineVerifyTest {

    private final ObjectMapper m = new ObjectMapper();
    private final List<WebSearchService.WebSource> pages = List.of(new WebSearchService.WebSource(
            "https://en.wikipedia.org/wiki/History_of_AI", "History of artificial intelligence", "en.wikipedia.org",
            "The field of AI research was founded at a workshop at Dartmouth College in 1956. Attendees became the leaders of AI research.",
            null, false));
    private final TimelineService.Era era = new TimelineService.Era("Birth of AI", 1950, 1969, "");

    private TimelineService.Event check(String json) throws Exception {
        return TimelineService.verify(m.readTree(json), pages, era, 0, new HashMap<>());
    }

    @Test
    void keepsEventsWhoseQuoteAndYearAreInTheSource() throws Exception {
        TimelineService.Event e = check("{\"year\":1956,\"title\":\"Dartmouth workshop\",\"what\":\"AI founded as a field.\",\"shift\":\"AI became a discipline.\",\"stance\":2,\"source\":\"S1\",\"quote\":\"The field of AI research was founded at a workshop at Dartmouth College in 1956\"}");
        assertThat(e).isNotNull();
        assertThat(e.year()).isEqualTo(1956);
        assertThat(e.source().url()).contains("History_of_AI");
    }

    @Test
    void dropsInventedQuotesWrongYearsAndMissingSources() throws Exception {
        assertThat(check("{\"year\":1956,\"title\":\"x\",\"what\":\"y\",\"source\":\"S1\",\"quote\":\"AI was declared impossible by every scientist in the world\"}")).isNull();
        assertThat(check("{\"year\":1962,\"title\":\"x\",\"what\":\"y\",\"source\":\"S1\",\"quote\":\"Attendees became the leaders of AI research\"}")).isNull();
        assertThat(check("{\"year\":1956,\"title\":\"x\",\"what\":\"y\",\"source\":\"S7\",\"quote\":\"Attendees became the leaders of AI research\"}")).isNull();
        assertThat(check("{\"year\":1990,\"title\":\"x\",\"what\":\"y\",\"source\":\"S1\",\"quote\":\"Attendees became the leaders of AI research\"}")).isNull();
    }
}
