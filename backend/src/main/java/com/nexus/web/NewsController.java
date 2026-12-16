package com.nexus.web;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * {@code GET /api/news/snapshot} — the latest headlines and live cricket scores, gathered from public
 * RSS feeds. The browser saves this every 30 minutes while online, so NEXUS can still answer
 * "score of ind vs sl" or "latest news" offline with the last saved copy (clearly marked with its time).
 * Nothing about the user is sent anywhere: the same feeds are fetched for everyone, and the result is
 * cached here for a few minutes.
 */
@RestController
@RequestMapping("/api/news")
public class NewsController {

    public record Score(String title, String link, String status, String published) {
    }

    public record Headline(String title, String source, String link, String topic, String published) {
    }

    public record Snapshot(Instant fetchedAt, List<Score> scores, List<Headline> headlines) {
    }

    private static final String GN = "https://news.google.com/rss";
    private static final String GN_TAIL = "hl=en-IN&gl=IN&ceid=IN:en";
    private static final String[][] TOPICS = {
            {"Top stories", GN + "?" + GN_TAIL},
            {"India", GN + "/headlines/section/topic/NATION?" + GN_TAIL},
            {"World", GN + "/headlines/section/topic/WORLD?" + GN_TAIL},
            {"Business", GN + "/headlines/section/topic/BUSINESS?" + GN_TAIL},
            {"Technology", GN + "/headlines/section/topic/TECHNOLOGY?" + GN_TAIL},
            {"Sports", GN + "/headlines/section/topic/SPORTS?" + GN_TAIL},
            {"Entertainment", GN + "/headlines/section/topic/ENTERTAINMENT?" + GN_TAIL},
            {"Science", GN + "/headlines/section/topic/SCIENCE?" + GN_TAIL},
            {"Health", GN + "/headlines/section/topic/HEALTH?" + GN_TAIL},
            {"Cricket", GN + "/search?q=cricket&" + GN_TAIL},
    };
    private static final String[] SCORE_FEEDS = {
            "https://static.cricinfo.com/rss/livescores.xml",
            "https://www.espncricinfo.com/rss/livescores.xml",
    };
    private static final long CACHE_MS = 5 * 60_000L;

    private static final Pattern ITEM = Pattern.compile("(?is)<item\\b[^>]*>(.*?)</item>");
    private static final Pattern CDATA = Pattern.compile("(?s)<!\\[CDATA\\[(.*?)]]>");

    private final SafeFetcher fetcher;
    private volatile Snapshot cached;

    public NewsController(SafeFetcher fetcher) {
        this.fetcher = fetcher;
    }

    @GetMapping("/snapshot")
    public Snapshot snapshot() {
        Snapshot c = cached;
        if (c != null && c.fetchedAt().toEpochMilli() + CACHE_MS > System.currentTimeMillis()) return c;
        synchronized (this) {
            c = cached;
            if (c != null && c.fetchedAt().toEpochMilli() + CACHE_MS > System.currentTimeMillis()) return c;
            Snapshot fresh = build();
            // Keep the previous copy if every feed failed this time.
            if (fresh.scores().isEmpty() && fresh.headlines().isEmpty() && c != null) return c;
            cached = fresh;
            return fresh;
        }
    }

    private Snapshot build() {
        CompletableFuture<List<Score>> scores = CompletableFuture.supplyAsync(this::scores);
        List<CompletableFuture<List<Headline>>> topics = new ArrayList<>();
        for (String[] t : TOPICS) topics.add(CompletableFuture.supplyAsync(() -> headlines(t[0], t[1])));
        List<Headline> all = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (CompletableFuture<List<Headline>> f : topics) {
            for (Headline h : f.join()) {
                if (seen.add(h.title().toLowerCase(Locale.ROOT))) all.add(h);
            }
        }
        return new Snapshot(Instant.now(), scores.join(), all);
    }

    private List<Score> scores() {
        for (String url : SCORE_FEEDS) {
            List<Score> out = new ArrayList<>();
            for (String item : items(url)) {
                String title = tag(item, "title");
                if (title.isBlank()) continue;
                String desc = tag(item, "description");
                // Cricinfo writes the score in the title ("India 245/4 * v Sri Lanka"); the description
                // sometimes adds the match state.
                String status = desc.equalsIgnoreCase(title) ? "" : desc;
                out.add(new Score(title, tag(item, "link"), status, date(tag(item, "pubDate"))));
            }
            if (!out.isEmpty()) return out;
        }
        return List.of();
    }

    private List<Headline> headlines(String topic, String url) {
        List<Headline> out = new ArrayList<>();
        for (String item : items(url)) {
            String title = tag(item, "title");
            if (title.isBlank()) continue;
            String source = tag(item, "source");
            // Google News titles end with " - Source".
            if (!source.isBlank() && title.endsWith(" - " + source)) {
                title = title.substring(0, title.length() - source.length() - 3).strip();
            }
            out.add(new Headline(title, source, tag(item, "link"), topic, date(tag(item, "pubDate"))));
            if (out.size() >= 25) break;
        }
        return out;
    }

    private List<String> items(String url) {
        try {
            return fetcher.get(url, 2_000_000, 10000).map(p -> {
                List<String> list = new ArrayList<>();
                Matcher m = ITEM.matcher(p.body());
                while (m.find() && list.size() < 80) list.add(m.group(1));
                return list;
            }).orElse(List.of());
        } catch (RuntimeException e) {
            return List.of();
        }
    }

    private static String tag(String xml, String name) {
        Matcher m = Pattern.compile("(?is)<" + name + "\\b[^>]*>(.*?)</" + name + ">").matcher(xml);
        if (!m.find()) return "";
        String v = m.group(1);
        Matcher cd = CDATA.matcher(v);
        if (cd.find()) v = cd.group(1);
        v = HtmlText.decode(v.replaceAll("(?s)<[^>]+>", " ")).replaceAll("(?s)<[^>]+>", " ");
        return v.replaceAll("\\s+", " ").strip();
    }

    private static String date(String rfc) {
        if (rfc == null || rfc.isBlank()) return null;
        try {
            return ZonedDateTime.parse(rfc.strip(), DateTimeFormatter.RFC_1123_DATE_TIME).toInstant().toString();
        } catch (RuntimeException e) {
            return null;
        }
    }
}
