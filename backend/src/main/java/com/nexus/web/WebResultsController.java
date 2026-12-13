package com.nexus.web;

import com.nexus.exception.InvalidRequestException;
import com.nexus.vault.Scope;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

/** {@code GET /api/web/search?q=…&page=1} — an ordinary list of web results, like a search engine's results page. */
@RestController
@RequestMapping("/api/web")
public class WebResultsController {

    public record WebResult(String title, String url, String site, String snippet, String published) {
    }

    public record WebResultsResponse(String query, int page, List<WebResult> results, boolean hasMore, String note) {
    }

    private final WebSearchService web;

    public WebResultsController(WebSearchService web) {
        this.web = web;
    }

    @GetMapping("/search")
    public WebResultsResponse search(@RequestParam("q") String q, @RequestParam(defaultValue = "1") int page) {
        String query = q == null ? "" : q.strip();
        if (query.isEmpty()) throw new InvalidRequestException("Type something to search the web.");
        if (query.length() > 300) throw new InvalidRequestException("Keep web searches under 300 characters.");
        int p = Math.max(1, Math.min(5, page));
        if (Scope.current().privateMode()) {
            return new WebResultsResponse(query, p, List.of(), false,
                    "Private mode is on, so nothing is sent to web search engines. Turn it off in Vault to search the web.");
        }
        List<WebResult> results = web.webResults(query, p).stream()
                .map(h -> new WebResult(h.title() == null || h.title().isBlank() ? WebSearchService.site(h.url()) : h.title(),
                        h.url(), WebSearchService.site(h.url()), h.snippet() == null ? "" : h.snippet(), h.published()))
                .toList();
        return new WebResultsResponse(query, p, results, !results.isEmpty() && p < 5,
                results.isEmpty() ? "The web search engines returned nothing for this search right now. Try again in a moment." : null);
    }
}
