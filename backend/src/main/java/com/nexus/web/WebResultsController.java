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

    /** A web page's readable text, for saving it in the browser to read and search offline. */
    public record SavedPage(String url, String title, String site, String text, java.time.Instant fetchedAt) {
    }

    private final WebSearchService web;
    private final SafeFetcher fetcher;

    public WebResultsController(WebSearchService web, SafeFetcher fetcher) {
        this.web = web;
        this.fetcher = fetcher;
    }

    /**
     * {@code GET /api/web/page?url=…} — fetches a public page (same safety rules as the answer engine:
     * public addresses only, size and time limited) and returns its title and readable text.
     */
    @GetMapping("/page")
    public SavedPage page(@RequestParam("url") String url) {
        String u = url == null ? "" : url.strip();
        if (!u.matches("(?i)^https?://\\S+$") || u.length() > 2000) {
            throw new InvalidRequestException("Give a full web address starting with http:// or https://.");
        }
        if (Scope.current().privateMode()) {
            throw new InvalidRequestException("Private mode is on, so NEXUS does not fetch web pages. Turn it off in Vault to save pages.");
        }
        SafeFetcher.Page page = fetcher.get(u, 3_000_000, 15000)
                .orElseThrow(() -> new InvalidRequestException("That page could not be downloaded (it may block robots, need a login, or be offline)."));
        String type = page.contentType() == null ? "" : page.contentType().toLowerCase(java.util.Locale.ROOT);
        String title;
        String text;
        if (type.contains("html") || type.isBlank()) {
            HtmlText.Extracted ex = HtmlText.extract(page.body());
            title = ex.title();
            text = ex.text();
        } else if (type.startsWith("text/")) {
            title = null;
            text = page.body();
        } else {
            throw new InvalidRequestException("Only web pages can be saved this way (this link is " + type + ").");
        }
        if (text == null || text.isBlank()) {
            throw new InvalidRequestException("No readable text was found on that page.");
        }
        String site = WebSearchService.site(page.url());
        return new SavedPage(page.url(), title == null || title.isBlank() ? site : title.strip(), site, text.strip(),
                java.time.Instant.now());
    }

    @GetMapping("/search")
    public WebResultsResponse search(@RequestParam("q") String q, @RequestParam(defaultValue = "1") int page) {
        String query = q == null ? "" : q.strip();
        if (query.isEmpty()) throw new InvalidRequestException("Type something to search the web.");
        if (query.length() > 300) {
            // Long questions (e.g. a pasted maths problem) are shortened at a word boundary instead of refused.
            int cut = query.lastIndexOf(' ', 300);
            query = query.substring(0, cut > 200 ? cut : 300).strip();
        }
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
