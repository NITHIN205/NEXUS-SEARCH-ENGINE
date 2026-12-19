package com.nexus.web;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.nexus.indexing.TextProcessor;
import org.junit.jupiter.api.Test;

import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

/** Web results must be about what was typed: lists an engine returns for some other search are dropped. */
class WebResultsRelevanceTest {

    private final TextProcessor tp = new TextProcessor();
    private final WebSearchService web = new WebSearchService(null, tp, new ObjectMapper());

    private Set<String> terms(String q) {
        return new LinkedHashSet<>(tp.queryTerms(q));
    }

    private static WebSearchService.Hit hit(String url, String title, String snippet) {
        return new WebSearchService.Hit(url, title, snippet, null, "bing");
    }

    @Test
    void dropsAListAnsweringAnotherSearch() {
        List<WebSearchService.Hit> calc = List.of(
                hit("https://calculator.name/what-is-2-plus-5", "What is 2 plus 5? — Solved with Steps", "So 2 + 5 = 7."),
                hit("https://www.coolconversion.com/math/what-is-2-plus-5", "What is 2 Plus 5 - CoolConversion", "2 + 5 = 7."),
                hit("https://www.symbolab.com/solver/algebra-calculator", "Algebra Calculator - Symbolab", "Solve equations."));
        assertThat(web.relevantOnly(calc, terms("todays news"))).isEmpty();

        List<WebSearchService.Hit> organs = List.of(
                hit("https://en.wikipedia.org/wiki/List_of_organs_of_the_human_body", "List of organs of the human body - Wikipedia", ""),
                hit("https://my.clevelandclinic.org/health/articles/organs", "Organs in the Body: Definition & Anatomy", ""));
        assertThat(web.relevantOnly(organs, terms("what is photosynthesis"))).isEmpty();
    }

    @Test
    void keepsResultsAboutTheSearch() {
        List<WebSearchService.Hit> news = List.of(
                hit("https://www.thehindu.com/news/", "Today's News, Latest News Headlines - The Hindu", "Breaking news from India."),
                hit("https://timesofindia.indiatimes.com/", "Latest News Today: Breaking News and Top Headlines", ""),
                hit("https://calculator.name/what-is-2-plus-5", "What is 2 plus 5?", "2 + 5 = 7"));
        assertThat(web.relevantOnly(news, terms("todays news")))
                .extracting(WebSearchService.Hit::url)
                .containsExactly("https://www.thehindu.com/news/", "https://timesofindia.indiatimes.com/");

        List<WebSearchService.Hit> cricket = List.of(
                hit("https://www.espncricinfo.com/live-cricket-score", "Live Cricket Scores | Today's Match Scorecard", ""));
        assertThat(web.relevantOnly(cricket, terms("cricket score"))).hasSize(1);
    }
}
