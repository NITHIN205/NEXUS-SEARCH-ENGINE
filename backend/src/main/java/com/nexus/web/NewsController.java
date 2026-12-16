package com.nexus.web;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * {@code GET /api/news/snapshot} — the latest headlines and live cricket scores. The browser saves this
 * every 30 minutes while online, so NEXUS can answer score and news questions offline from the last copy.
 */
@RestController
@RequestMapping("/api/news")
public class NewsController {

    private final LiveNews news;

    public NewsController(LiveNews news) {
        this.news = news;
    }

    @GetMapping("/snapshot")
    public LiveNews.Snapshot snapshot() {
        return news.snapshot();
    }
}
