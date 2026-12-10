package com.nexus.web;

import org.junit.jupiter.api.Test;

import java.net.InetAddress;
import java.net.URI;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class WebParsingTest {

    @Test
    void parsesBingRss() {
        String xml = "<rss><channel><item><title>PostgreSQL vs MongoDB &amp; more</title><link>https://example.com/pg-vs-mongo</link>"
                + "<description>A comparison of the two databases.</description><pubDate>Mon, 01 Dec 2026 10:00:00 GMT</pubDate></item>"
                + "<item><title>No link</title><link>javascript:x</link></item></channel></rss>";
        List<WebSearchService.Hit> hits = WebSearchService.parseBingRss(xml);
        assertThat(hits).hasSize(1);
        assertThat(hits.get(0).title()).isEqualTo("PostgreSQL vs MongoDB & more");
        assertThat(hits.get(0).published()).contains("2026");
    }

    @Test
    void parsesDuckDuckGoAndSkipsAds() {
        String html = "<a rel=\"nofollow\" class=\"result__a\" href=\"https://duckduckgo.com/y.js?ad_provider=x\">Ad</a>"
                + "<a class=\"result__snippet\" href=\"#\">ad text</a>"
                + "<a rel=\"nofollow\" class=\"result__a\" href=\"//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.postgresql.org%2Fabout%2F&amp;rut=abc\">About <b>PostgreSQL</b></a>"
                + "<a class=\"result__snippet\" href=\"#\">PostgreSQL is a powerful, open source object-relational database.</a>";
        List<WebSearchService.Hit> hits = WebSearchService.parseDuckDuckGo(html);
        assertThat(hits).extracting(WebSearchService.Hit::url).containsExactly("https://www.postgresql.org/about/");
        assertThat(hits.get(0).title()).isEqualTo("About PostgreSQL");
    }

    @Test
    void extractsReadableTextFromHtml() {
        String html = "<html><head><title>Quantum computing &ndash; Guide</title><script>var x=1;</script></head><body>"
                + "<nav>Home | About</nav><article><h1>Quantum computing</h1><p>A qubit can be in a superposition of 0 and 1.</p>"
                + "<p>" + "Entanglement links qubits. ".repeat(30) + "</p></article><footer>Copyright</footer></body></html>";
        HtmlText.Extracted ex = HtmlText.extract(html);
        assertThat(ex.title()).isEqualTo("Quantum computing – Guide");
        assertThat(ex.text()).contains("superposition").doesNotContain("var x").doesNotContain("Home | About").doesNotContain("Copyright");
    }

    @Test
    void refusesPrivateAndLocalAddresses() throws Exception {
        assertThat(SafeFetcher.allowed(URI.create("http://localhost/x"))).isFalse();
        assertThat(SafeFetcher.allowed(URI.create("http://127.0.0.1/x"))).isFalse();
        assertThat(SafeFetcher.allowed(URI.create("http://169.254.169.254/latest/meta-data"))).isFalse();
        assertThat(SafeFetcher.allowed(URI.create("http://10.0.0.5/"))).isFalse();
        assertThat(SafeFetcher.allowed(URI.create("ftp://example.com/"))).isFalse();
        assertThat(SafeFetcher.allowed(URI.create("https://example.com:8443/"))).isFalse();
        assertThat(SafeFetcher.isPublic(InetAddress.getByName("8.8.8.8"))).isTrue();
        assertThat(SafeFetcher.isPublic(InetAddress.getByName("100.64.1.1"))).isFalse();
        assertThat(SafeFetcher.isPublic(InetAddress.getByName("::ffff:127.0.0.1"))).isFalse();
    }

    @Test
    void dropsHomePagesAndUnwrapsNewsLinks() {
        assertThat(WebSearchService.articleLike("https://www.cnn.com/")).isFalse();
        assertThat(WebSearchService.articleLike("https://news.google.com/home?hl=en-US")).isFalse();
        assertThat(WebSearchService.articleLike("https://www.timeanddate.com/calendar/?year=2026")).isFalse();
        assertThat(WebSearchService.articleLike("https://www.theverge.com/ai/123/new-model-released")).isTrue();
        assertThat(WebSearchService.articleLike("https://account.mongodb.com/account")).isFalse();
        assertThat(WebSearchService.articleLike("https://www.mongodb.com/try/download/community")).isFalse();
        assertThat(WebSearchService.unwrapRedirect("http://www.bing.com/news/apiclick.aspx?ref=FexRss&aid=&url=https%3a%2f%2fexample.com%2fstory&c=1"))
                .isEqualTo("https://example.com/story");
        List<WebSearchService.Hit> hits = WebSearchService.parseBingRss("<item><title>T</title><link>https://example.com/a?x=1&amp;y=2</link><description>d</description></item>");
        assertThat(hits.get(0).url()).isEqualTo("https://example.com/a?x=1&y=2");
    }

    @Test
    void normalizesUrlsForDedup() {
        assertThat(WebSearchService.normalize("https://www.example.com/a/")).isEqualTo(WebSearchService.normalize("http://example.com/a"));
    }

    @Test
    void offTopicPagesAreRejected() {
        WebSearchService w = new WebSearchService(null, new com.nexus.indexing.TextProcessor(), null);
        java.util.List<String> q = new com.nexus.indexing.TextProcessor().queryTerms("Explain normalization using both my uploaded notes and current web research");
        assertThat(w.onTopic("How to see recently opened files in Windows 11", q)).isFalse();
        assertThat(w.onTopic("Database normalization is the process of structuring a relational database", q)).isTrue();
    }

    @Test
    void passingMentionsDoNotCountAndWikiQueriesAreKeywords() {
        WebSearchService w = new WebSearchService(null, new com.nexus.indexing.TextProcessor(), null);
        java.util.List<String> q = new com.nexus.indexing.TextProcessor().queryTerms("Explain database normalization using my notes and current web research");
        String war = "The war began in October. " + "Fighting continued across the region with many casualties reported. ".repeat(60)
                + "Talks on normalization of relations stalled. " + "The database of casualties grew. ";
        assertThat(w.onTopic(war, q)).isFalse();
        String dbms = "Database normalization organises tables. ".repeat(3) + "First normal form requires atomic values. ".repeat(40) + "Normalization reduces redundancy in a database.";
        assertThat(w.onTopic(dbms, q)).isTrue();
        assertThat(WebSearchService.wikiQuery("latest definition and examples of database normalization 2024-2026")).isEqualTo("database normalization");
    }

    @Test
    void longQuestionsStillFindRelevantPagesAndQueriesAreShortened() {
        WebSearchService w = new WebSearchService(null, new com.nexus.indexing.TextProcessor(), null);
        java.util.List<String> q = new com.nexus.indexing.TextProcessor().queryTerms(
                "Explain quantum computing from a beginner level to an advanced level, including the key equations involved.");
        String page = "Quantum computing uses qubits. ".repeat(5) + "A quantum computer exploits superposition. ".repeat(20);
        assertThat(w.onTopic(page, q)).isTrue();
        assertThat(WebSearchService.searchQuery("Explain quantum computing from a beginner level to an advanced level, including the key equations involved."))
                .isEqualTo("quantum computing beginner advanced equations");
        assertThat(WebSearchService.searchQuery("latest AI news 2026")).isEqualTo("latest AI news 2026");
    }

    @Test
    void abbreviationsCount() {
        WebSearchService w = new WebSearchService(null, new com.nexus.indexing.TextProcessor(), null);
        java.util.List<String> q = new com.nexus.indexing.TextProcessor().queryTerms("What are the latest developments in artificial intelligence?");
        assertThat(w.onTopic("AI labs shipped new models. ".repeat(10) + "AI regulation advanced in Europe. ".repeat(10), q)).isTrue();
    }

    @Test
    void topicQueries() {
        WebSearchService w = new WebSearchService(null, new com.nexus.indexing.TextProcessor(), null);
        assertThat(w.topicQuery("Explain quantum computing from beginner to advanced, with the key equations.")).isEqualTo("quantum computing equations");
        assertThat(w.topicQuery("What are the latest developments in artificial intelligence?")).isEqualTo("artificial intelligence");
        assertThat(w.topicQuery("Compare PostgreSQL and MongoDB.")).isEqualTo("PostgreSQL MongoDB");
    }
}
