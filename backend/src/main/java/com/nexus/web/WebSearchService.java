package com.nexus.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nexus.indexing.TextProcessor;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.URLDecoder;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Real web research for the answer engine: searches the web (Bing, DuckDuckGo and Wikipedia, no API key
 * needed), opens the best pages, and keeps the passages that are about the question. Every source handed
 * to the AI is a page NEXUS actually found and read — nothing is invented.
 */
@Service
public class WebSearchService {

    private static final Logger log = LoggerFactory.getLogger(WebSearchService.class);
    private static final Set<String> SKIP_HOSTS = Set.of("youtube.com", "facebook.com", "instagram.com", "tiktok.com",
            "pinterest.com", "x.com", "twitter.com", "linkedin.com", "reddit.com", "quora.com", "amazon.com",
            "bing.com", "duckduckgo.com", "msn.com");
    private static final Pattern RSS_ITEM = Pattern.compile("(?s)<item>(.*?)</item>");
    private static final Pattern DDG_LINK = Pattern.compile("(?s)<a[^>]+class=\"result__a\"[^>]+href=\"([^\"]+)\"[^>]*>(.*?)</a>");
    private static final Pattern DDG_SNIPPET = Pattern.compile("(?s)<a[^>]+class=\"result__snippet\"[^>]*>(.*?)</a>");

    /** A search hit: a real URL returned by a search engine. */
    public record Hit(String url, String title, String snippet, String published, String engine) {
    }

    /** A web source given to the AI: a page that was found and read. */
    public record WebSource(String url, String title, String site, String passage, String published, boolean snippetOnly) {
    }

    private final SafeFetcher fetcher;
    private final TextProcessor textProcessor;
    private final ObjectMapper mapper;
    private final ExecutorService pool = Executors.newVirtualThreadPerTaskExecutor();

    public WebSearchService(SafeFetcher fetcher, TextProcessor textProcessor, ObjectMapper mapper) {
        this.fetcher = fetcher;
        this.textProcessor = textProcessor;
        this.mapper = mapper;
    }

    /** Runs the searches, reads the best pages, and returns at most {@code maxSources} sources. */
    public List<WebSource> research(List<String> queries, String question, int maxSources, Consumer<String> status) {
        return research(queries, question, maxSources, false, status);
    }

    /** @param news also search recent news articles (for current-events questions); news results come first. */
    public List<WebSource> research(List<String> rawQueries, String question, int maxSources, boolean news, Consumer<String> status) {
        return research(rawQueries, question, maxSources, news, status, null);
    }

    /**
     * @param years optional {from, to}: passages that mention a year in this range are preferred (used by the
     *              idea-evolution timeline to read what a page says about one era).
     */
    public List<WebSource> research(List<String> rawQueries, String question, int maxSources, boolean news, Consumer<String> status, int[] years) {
        List<String> queries = new ArrayList<>(rawQueries.stream().map(WebSearchService::searchQuery).distinct().toList());
        // Search engines answer long queries poorly; a short topic query ("quantum computing") is always added.
        String topic = topicQuery(question);
        if (!topic.isBlank() && queries.stream().noneMatch(q -> q.equalsIgnoreCase(topic))) queries.add(topic);
        Map<String, Hit> hits = new LinkedHashMap<>();
        List<Future<List<Hit>>> searches = new ArrayList<>();
        if (news) {
            for (String q : queries) searches.add(pool.submit(() -> bingNews(q)));
        }
        for (String q : queries) {
            searches.add(pool.submit(() -> bing(q)));
            searches.add(pool.submit(() -> duckDuckGo(q)));
        }
        searches.add(pool.submit(() -> wikipedia(topic.isBlank() ? wikiQuery(queries.get(0)) : topic)));
        List<List<Hit>> lists = new ArrayList<>();
        // One shared deadline for all engines (they run in parallel), so a slow engine can't add its wait to the others'.
        long searchDeadline = System.currentTimeMillis() + 4500;
        for (Future<List<Hit>> f : searches) lists.add(await(f, Math.max(1, searchDeadline - System.currentTimeMillis())).orElse(List.of()));
        // Interleave the engines so one engine's quirks don't decide everything.
        for (int i = 0; i < 10; i++) {
            for (List<Hit> l : lists) {
                if (i < l.size()) {
                    Hit h = l.get(i);
                    String key = normalize(h.url());
                    if (key != null && !skipped(h.url()) && articleLike(h.url())) hits.putIfAbsent(key, h);
                }
            }
        }
        if (hits.isEmpty()) {
            status.accept("The web search engines returned nothing for this question.");
            return List.of();
        }
        List<Hit> candidates = new ArrayList<>(hits.values()).subList(0, Math.min(hits.size(), maxSources + 6));
        status.accept("Reading " + candidates.size() + " web pages…");
        List<String> stems = textProcessor.queryTerms(question + " " + String.join(" ", queries));
        List<String> questionStems = textProcessor.queryTerms(question);
        List<Future<Optional<WebSource>>> reads = new ArrayList<>();
        for (Hit h : candidates) reads.add(pool.submit(() -> read(h, stems, questionStems, years)));
        List<WebSource> out = new ArrayList<>();
        Set<String> sites = new HashSet<>();
        // Pages are read in parallel; slow pages get at most ~5s in total, then their search summary is used instead.
        long readDeadline = System.currentTimeMillis() + 5000;
        for (int i = 0; i < reads.size(); i++) {
            Optional<WebSource> s = await(reads.get(i), Math.max(1, readDeadline - System.currentTimeMillis())).orElse(Optional.empty());
            Hit h = candidates.get(i);
            if (s.isEmpty() && h.snippet() != null && h.snippet().length() > 60 && onTopic(h.title() + " " + h.snippet(), questionStems)) {
                // The page could not be opened; the search engine's own summary of it is still a real, cited source.
                s = Optional.of(new WebSource(h.url(), h.title(), site(h.url()), h.snippet(), h.published(), true));
            }
            if (s.isPresent()) {
                WebSource w = s.get();
                if (sites.add(w.site() + "|" + w.title()) || out.size() < 2) out.add(w);
            }
            if (out.size() >= maxSources) break;
        }
        // Pages that were actually read come before search-engine summaries.
        out.sort((a, b) -> Boolean.compare(a.snippetOnly(), b.snippetOnly()));
        return out;
    }

    private Optional<WebSource> read(Hit h, List<String> stems, List<String> questionStems, int[] years) {
        if (h.url().contains("wikipedia.org/wiki/")) return wikipediaPage(h, stems, questionStems, years);
        Optional<SafeFetcher.Page> page = fetcher.get(h.url(), 1_500_000, 7000);
        if (page.isEmpty()) return Optional.empty();
        String body = page.get().body();
        String text;
        String title = h.title();
        if (page.get().contentType().contains("html") || body.stripLeading().startsWith("<")) {
            HtmlText.Extracted ex = HtmlText.extract(body);
            text = ex.text();
            if (title == null || title.isBlank()) title = ex.title();
        } else {
            text = body;
        }
        if (text.length() < 300) return Optional.empty();
        if (!onTopic(title + "\n" + text, questionStems)) return Optional.empty();
        String passage = relevantPassage(text, stems, years == null ? 1300 : 1700, years);
        if (passage.isBlank()) return Optional.empty();
        return Optional.of(new WebSource(page.get().url(), HtmlText.clean(title), site(page.get().url()), passage, h.published(), false));
    }

    private static final Set<String> GENERIC = Set.of("explain", "latest", "current", "recent", "new", "use", "web", "research",
            "search", "find", "tell", "give", "best", "today", "news", "develop", "inform", "question", "answer", "compar",
            "differ", "summar", "list", "detail", "simpl", "exampl", "help", "about", "updat", "year", "upload", "note", "document",
            "pdf", "file", "both", "combin", "also", "plu", "internet", "onlin", "sourc", "beginn", "advanc", "everi", "line",
            "definit", "literatur", "concept", "work", "how", "what", "why", "us", "includ", "involv", "level", "kei");

    /**
     * A page is on topic if it mentions at least two of the question's meaningful words (not words like
     * "latest"), and its main subject word appears several times — a single passing mention is not enough.
     */
    boolean onTopic(String text, List<String> stems) {
        Set<String> core = coreStems(stems);
        if (core.isEmpty()) return true;
        String t = text.length() > 300_000 ? text.substring(0, 300_000) : text;
        Map<String, Integer> counts = new java.util.HashMap<>();
        for (String w : textProcessor.queryTerms(t)) {
            if (core.contains(w)) counts.merge(w, 1, Integer::sum);
            List<String> full = ACRONYMS.get(w);
            if (full != null && core.containsAll(full)) for (String f : full) counts.merge(f, 1, Integer::sum);
        }
        int distinct = counts.size();
        int strongest = counts.values().stream().mapToInt(Integer::intValue).max().orElse(0);
        int needDistinct = Math.min(2, core.size());
        int needRepeat = t.length() < 2500 ? 1 : 3;
        return distinct >= needDistinct && strongest >= needRepeat;
    }

    /** Common abbreviations: a page saying "AI" is about "artificial intelligence". Values are word stems. */
    private static final Map<String, List<String>> ACRONYMS = Map.ofEntries(
            Map.entry("ai", List.of("artifici", "intellig")), Map.entry("ml", List.of("machin", "learn")),
            Map.entry("dl", List.of("deep", "learn")), Map.entry("llm", List.of("languag", "model")),
            Map.entry("nlp", List.of("natur", "languag")), Map.entry("dbm", List.of("databas", "manag")),
            Map.entry("os", List.of("oper", "system")), Map.entry("iot", List.of("internet", "thing")),
            Map.entry("cpu", List.of("process", "unit")), Map.entry("gpu", List.of("graphic", "process")),
            Map.entry("oop", List.of("object", "orient")), Map.entry("vr", List.of("virtual", "realiti")));

    private static Set<String> coreStems(List<String> stems) {
        Set<String> core = new java.util.LinkedHashSet<>();
        for (String s : stems) {
            boolean generic = false;
            for (String g : GENERIC) if (s.startsWith(g)) generic = true;
            if (!generic && !s.matches("\\d+")) core.add(s);
        }
        return core;
    }

    private static final Set<String> FILLER = Set.of("explain", "describe", "tell", "me", "about", "from", "a", "an", "the",
            "to", "of", "in", "on", "for", "with", "and", "or", "including", "involved", "level", "levels", "what", "is",
            "are", "how", "does", "do", "why", "please", "give", "detailed", "simple", "terms", "key", "main", "its", "their");

    /** Search engines work best with keywords: long sentence-like queries are cut down to at most 8 words. */
    public static String searchQuery(String q) {
        String[] words = q.replaceAll("[?!.,;:\"]", " ").strip().split("\\s+");
        if (words.length <= 8) return q.strip();
        List<String> kept = new ArrayList<>();
        for (String w : words) {
            if (!FILLER.contains(w.toLowerCase(Locale.ROOT))) kept.add(w);
            if (kept.size() >= 8) break;
        }
        return kept.isEmpty() ? q.strip() : String.join(" ", kept);
    }

    /** The first two or three meaningful words of the question, in order: its topic. */
    String topicQuery(String question) {
        List<String> words = new ArrayList<>();
        for (String w : question.replaceAll("[^\\p{L}\\p{N}+#.\\- ]", " ").split("\\s+")) {
            String lw = w.toLowerCase(Locale.ROOT).replaceAll("^[.\\-]+|[.\\-]+$", "");
            if (lw.length() < 2 || FILLER.contains(lw) || lw.matches("\\d+")) continue;
            List<String> st = textProcessor.queryTerms(lw);
            if (st.isEmpty()) continue;
            boolean generic = false;
            for (String g : GENERIC) if (st.get(0).startsWith(g)) generic = true;
            if (generic) continue;
            words.add(w.replaceAll("^[.\\-]+|[.\\-]+$", ""));
            if (words.size() >= 3) break;
        }
        return String.join(" ", words);
    }

    /** Keyword form of a query for Wikipedia (its search does badly with years and words like "latest"). */
    static String wikiQuery(String q) {
        String out = q.replaceAll("\\b(19|20)\\d\\d(\\s*[-–]\\s*(19|20)?\\d\\d)?\\b", " ")
                .replaceAll("(?i)\\b(latest|recent|current|new|newest|definition|definitions|examples?|literature|research|news|"
                        + "updates?|today|explain|explained|overview|introduction|in|of|the|and|or|a|an|to|for|with|on|up)\\b", " ")
                .replaceAll("\\s+", " ").strip();
        return out.isEmpty() ? q : out;
    }

    /** The parts of a page that share the most words with the question, in page order. */
    String relevantPassage(String text, List<String> stems, int budget) {
        return relevantPassage(text, stems, budget, null);
    }

    private static final Pattern YEAR = Pattern.compile("\\b(1[5-9]\\d\\d|20\\d\\d)s?\\b");

    String relevantPassage(String text, List<String> stems, int budget, int[] years) {
        List<String> chunks = new ArrayList<>();
        StringBuilder cur = new StringBuilder();
        for (String line : text.split("\n")) {
            if (cur.length() + line.length() > 450 && cur.length() > 0) {
                chunks.add(cur.toString().strip());
                cur.setLength(0);
            }
            cur.append(line).append(' ');
            if (chunks.size() > 400) break;
        }
        if (cur.length() > 0) chunks.add(cur.toString().strip());
        Set<String> want = new HashSet<>(stems);
        double[] score = new double[chunks.size()];
        for (int i = 0; i < chunks.size(); i++) {
            List<String> words = textProcessor.queryTerms(chunks.get(i));
            Set<String> distinct = new HashSet<>();
            int hits = 0;
            for (String w : words) {
                if (want.contains(w)) {
                    hits++;
                    distinct.add(w);
                }
            }
            score[i] = distinct.size() * 2.0 + Math.min(hits, 12) * 0.25 + (i < 3 ? 0.4 : 0);
            if (years != null) {
                Matcher ym = YEAR.matcher(chunks.get(i));
                boolean inRange = false;
                while (ym.find()) {
                    int y = Integer.parseInt(ym.group(1));
                    if (y >= years[0] && y <= years[1]) inRange = true;
                }
                score[i] += inRange ? 4.0 : -1.0;
            }
        }
        List<Integer> order = new ArrayList<>();
        for (int i = 0; i < chunks.size(); i++) order.add(i);
        order.sort((a, b) -> Double.compare(score[b], score[a]));
        List<Integer> picked = new ArrayList<>();
        int used = 0;
        for (int i : order) {
            if (score[i] <= 0.4 && !picked.isEmpty()) break;
            if (used + chunks.get(i).length() > budget && !picked.isEmpty()) continue;
            picked.add(i);
            used += chunks.get(i).length();
            if (used >= budget) break;
        }
        picked.sort(Integer::compare);
        StringBuilder b = new StringBuilder();
        int last = -2;
        for (int i : picked) {
            if (b.length() > 0) b.append(i == last + 1 ? " " : " … ");
            b.append(chunks.get(i));
            last = i;
        }
        String s = b.toString();
        return s.length() > budget + 300 ? s.substring(0, budget + 300) + "…" : s;
    }

    // ------------------------------------------------------------------ search engines

    List<Hit> bing(String q) {
        String url = "https://www.bing.com/search?format=rss&setlang=en-US&cc=US&count=10&q=" + enc(q);
        Optional<SafeFetcher.Page> page = fetcher.get(url, 400_000, 7000);
        if (page.isEmpty()) return List.of();
        return parseBingRss(page.get().body());
    }

    List<Hit> bingNews(String q) {
        String url = "https://www.bing.com/news/search?format=rss&setlang=en-US&cc=US&q=" + enc(q.replaceAll("\\b20\\d\\d\\b", "").strip());
        Optional<SafeFetcher.Page> page = fetcher.get(url, 400_000, 7000);
        if (page.isEmpty()) return List.of();
        List<Hit> out = new ArrayList<>();
        for (Hit h : parseBingRss(page.get().body())) out.add(new Hit(h.url(), h.title(), h.snippet(), h.published(), "bing-news"));
        return out;
    }

    static List<Hit> parseBingRss(String xml) {
        List<Hit> out = new ArrayList<>();
        Matcher m = RSS_ITEM.matcher(xml);
        while (m.find() && out.size() < 10) {
            String item = m.group(1);
            String link = HtmlText.decode(tag(item, "link")).strip();
            link = unwrapRedirect(link);
            if (link.isBlank() || !link.startsWith("http")) continue;
            out.add(new Hit(link, HtmlText.clean(HtmlText.decode(tag(item, "title"))),
                    HtmlText.clean(HtmlText.decode(tag(item, "description")).replaceAll("<[^>]+>", " ")),
                    emptyToNull(tag(item, "pubDate")), "bing"));
        }
        return out;
    }

    List<Hit> duckDuckGo(String q) {
        Optional<SafeFetcher.Page> page = fetcher.get("https://html.duckduckgo.com/html/?kl=us-en&q=" + enc(q), 600_000, 7000);
        if (page.isEmpty()) return List.of();
        return parseDuckDuckGo(page.get().body());
    }

    static List<Hit> parseDuckDuckGo(String html) {
        List<Hit> out = new ArrayList<>();
        Matcher links = DDG_LINK.matcher(html);
        Matcher snippets = DDG_SNIPPET.matcher(html);
        while (links.find() && out.size() < 10) {
            String href = HtmlText.decode(links.group(1));
            String snippet = snippets.find() ? HtmlText.clean(HtmlText.decode(snippets.group(1).replaceAll("<[^>]+>", ""))) : "";
            if (href.contains("duckduckgo.com/y.js") || href.contains("ad_provider")) continue; // ads
            int u = href.indexOf("uddg=");
            if (u >= 0) {
                String enc = href.substring(u + 5);
                int amp = enc.indexOf('&');
                href = URLDecoder.decode(amp >= 0 ? enc.substring(0, amp) : enc, StandardCharsets.UTF_8);
            } else if (href.startsWith("//")) {
                href = "https:" + href;
            }
            if (!href.startsWith("http")) continue;
            out.add(new Hit(href, HtmlText.clean(HtmlText.decode(links.group(2).replaceAll("<[^>]+>", ""))), snippet, null, "duckduckgo"));
        }
        return out;
    }

    private static final Pattern NEWSY = Pattern.compile("(?i)\\b(news|headlines?|latest|today'?s?|breaking|score|scores|live|update|updates)\\b");

    /** Google News search (RSS), for news-like searches; links open the article through Google News. */
    List<Hit> googleNews(String q) {
        String url = "https://news.google.com/rss/search?hl=en-IN&gl=IN&ceid=IN:en&q=" + enc(q);
        Optional<SafeFetcher.Page> page = fetcher.get(url, 800_000, 7000);
        if (page.isEmpty()) return List.of();
        List<Hit> out = new ArrayList<>();
        for (Hit h : parseBingRss(page.get().body())) out.add(new Hit(h.url(), h.title(), h.snippet(), h.published(), "google-news"));
        return out;
    }

    /** Wikipedia's own search: up to {@code limit} articles, as results with a snippet. */
    List<Hit> wikipediaList(String q, int limit) {
        Optional<SafeFetcher.Page> page = fetcher.get("https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=" + limit + "&srsearch=" + enc(q), 200_000, 6000);
        if (page.isEmpty()) return List.of();
        List<Hit> out = new ArrayList<>();
        try {
            for (JsonNode r : mapper.readTree(page.get().body()).path("query").path("search")) {
                String title = r.path("title").asText("");
                if (title.isBlank()) continue;
                String snippet = HtmlText.clean(HtmlText.decode(r.path("snippet").asText("").replaceAll("<[^>]+>", "")));
                out.add(new Hit("https://en.wikipedia.org/wiki/" + title.replace(' ', '_'), title + " - Wikipedia", snippet, null, "wikipedia"));
            }
        } catch (Exception e) {
            log.debug("Wikipedia list failed: {}", e.getMessage());
        }
        return out;
    }

    List<Hit> wikipedia(String q) {
        Optional<SafeFetcher.Page> page = fetcher.get("https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=2&srsearch=" + enc(q), 200_000, 6000);
        if (page.isEmpty()) return List.of();
        List<Hit> out = new ArrayList<>();
        try {
            for (JsonNode r : mapper.readTree(page.get().body()).path("query").path("search")) {
                String title = r.path("title").asText("");
                if (title.isBlank()) continue;
                String snippet = HtmlText.clean(HtmlText.decode(r.path("snippet").asText("").replaceAll("<[^>]+>", "")));
                out.add(new Hit("https://en.wikipedia.org/wiki/" + title.replace(' ', '_'), title + " - Wikipedia", snippet, null, "wikipedia"));
            }
        } catch (Exception e) {
            log.debug("Wikipedia parse failed: {}", e.getMessage());
        }
        return out;
    }

    private Optional<WebSource> wikipediaPage(Hit h, List<String> stems, List<String> questionStems, int[] years) {
        String title = h.url().substring(h.url().indexOf("/wiki/") + 6);
        Optional<SafeFetcher.Page> page = fetcher.get("https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&format=json&redirects=1&titles=" + enc(URLDecoder.decode(title, StandardCharsets.UTF_8).replace('_', ' ')), 1_500_000, 7000);
        if (page.isEmpty()) return Optional.empty();
        try {
            for (JsonNode p : mapper.readTree(page.get().body()).path("query").path("pages")) {
                String text = p.path("extract").asText("");
                if (text.length() < 300 || !onTopic(h.title() + "\n" + text, questionStems)) continue;
                String passage = relevantPassage(text, stems, years == null ? 1300 : 1700, years);
                return Optional.of(new WebSource(h.url(), h.title(), "en.wikipedia.org", passage, null, false));
            }
        } catch (Exception e) {
            log.debug("Wikipedia extract failed: {}", e.getMessage());
        }
        return Optional.empty();
    }

    /** Why each candidate page was kept or dropped (for checking the deployment). */
    // ------------------------------------------------------------------ Google-style results list

    private static final Set<String> LIST_SKIP_HOSTS = Set.of("bing.com", "duckduckgo.com", "msn.com");
    private final Map<String, CachedList> listCache = new java.util.concurrent.ConcurrentHashMap<>();

    private record CachedList(long at, List<Hit> hits) {
    }

    /**
     * One page of ordinary web results (title, link, snippet), like a search engine's results list: Bing and
     * DuckDuckGo are asked in parallel (Indian English region) and their results merged, Bing first, without
     * duplicates. Results are kept for 10 minutes so repeated searches are instant.
     */
    public List<Hit> webResults(String query, int page) {
        String q = query.strip();
        int p = Math.max(1, Math.min(5, page));
        String key = p + "|" + q.toLowerCase(Locale.ROOT);
        CachedList cached = listCache.get(key);
        if (cached != null && System.currentTimeMillis() - cached.at() < 600_000) return cached.hits();

        Future<List<Hit>> bing = pool.submit(() -> {
            String url = "https://www.bing.com/search?format=rss&setlang=en-IN&cc=IN&count=10&first=" + ((p - 1) * 10 + 1)
                    + "&q=" + enc(q);
            return fetcher.get(url, 400_000, 7000).map(pg -> parseBingRss(pg.body())).orElse(List.of());
        });
        Future<List<Hit>> ddg = pool.submit(() -> {
            String url = "https://html.duckduckgo.com/html/?kl=in-en&q=" + enc(q) + (p > 1 ? "&s=" + ((p - 1) * 30) + "&dc=" + ((p - 1) * 30 + 1) : "");
            return fetcher.get(url, 600_000, 7000).map(pg -> parseDuckDuckGo(pg.body())).orElse(List.of());
        });
        List<Hit> first = await(bing, 9000).orElse(List.of());
        List<Hit> second = await(ddg, 9000).orElse(List.of());
        // Engines sometimes answer an automated request with the results of a different search (e.g. "what is
        // 2 plus 5" for "todays news"). Only results about what was typed are kept, and an engine whose list is
        // mostly about something else is ignored completely.
        Set<String> terms = new java.util.LinkedHashSet<>(textProcessor.queryTerms(q));
        first = relevantOnly(first, terms);
        second = relevantOnly(second, terms);

        Map<String, Hit> merged = new LinkedHashMap<>();
        for (List<Hit> list : List.of(first, second)) {
            for (Hit h : list) {
                String k = normalize(h.url());
                if (k == null) continue;
                String host = site(h.url());
                boolean skip = false;
                for (String s : LIST_SKIP_HOSTS) if (host.equals(s) || host.endsWith("." + s)) skip = true;
                if (!skip) merged.putIfAbsent(k.replaceFirst("/$", ""), h);
            }
        }
        if (p == 1 && merged.size() < 5) {
            // Too few results about the search: ask other sources too. News-like searches ask news first,
            // everything else asks Wikipedia first.
            boolean newsy = NEWSY.matcher(q).find();
            Future<List<Hit>> bingUs = pool.submit(() -> bing(q));
            Future<List<Hit>> wiki = pool.submit(() -> wikipediaList(q, 5));
            Future<List<Hit>> bNews = pool.submit(() -> bingNews(q));
            Future<List<Hit>> gNews = pool.submit(() -> googleNews(q));
            List<List<Hit>> extra = new ArrayList<>();
            extra.add(relevantOnly(await(bingUs, 9000).orElse(List.of()), terms));
            List<Hit> w = relevantOnly(await(wiki, 9000).orElse(List.of()), terms);
            List<Hit> n1 = relevantOnly(await(bNews, 9000).orElse(List.of()), terms);
            List<Hit> n2 = relevantOnly(await(gNews, 9000).orElse(List.of()), terms);
            if (newsy) { extra.add(n1); extra.add(n2); extra.add(w); } else { extra.add(w); extra.add(n1); extra.add(n2); }
            for (List<Hit> list : extra) {
                for (Hit h : list) {
                    String k = normalize(h.url());
                    if (k != null) merged.putIfAbsent(k.replaceFirst("/$", ""), h);
                }
            }
        }
        List<Hit> out = List.copyOf(merged.values());
        if (!out.isEmpty()) {
            if (listCache.size() > 300) listCache.clear();
            listCache.put(key, new CachedList(System.currentTimeMillis(), out));
        }
        return out;
    }

    /** True when a result's title, snippet or address mentions enough of the words that were searched for. */
    boolean matchesQuery(Hit h, Set<String> terms) {
        if (terms.isEmpty()) return true;
        String text = (h.title() == null ? "" : h.title()) + " " + (h.snippet() == null ? "" : h.snippet()) + " "
                + h.url().replaceAll("[/._?=&#:%+-]+", " ");
        Set<String> words = new java.util.HashSet<>(textProcessor.queryTerms(text));
        int found = 0;
        for (String t : terms) {
            boolean hit = words.contains(t);
            if (!hit && t.length() >= 4) for (String w : words) if (w.length() >= 4 && (w.startsWith(t) || t.startsWith(w))) { hit = true; break; }
            if (hit) found++;
        }
        int need = terms.size() <= 2 ? 1 : (terms.size() + 1) / 2;
        return found >= need;
    }

    /** The results that are about the search; none at all when most of the list is about another search. */
    List<Hit> relevantOnly(List<Hit> hits, Set<String> terms) {
        if (hits.isEmpty() || terms.isEmpty()) return hits;
        List<Hit> keep = new ArrayList<>();
        for (Hit h : hits) if (matchesQuery(h, terms)) keep.add(h);
        if (keep.size() * 10 < hits.size() * 3) return List.of(); // under 30% on topic: the list answers some other search
        return keep;
    }

    public List<Map<String, Object>> diagnose(String question) {
        String q = searchQuery(question);
        List<String> stems = textProcessor.queryTerms(question);
        List<Hit> all = new ArrayList<>();
        all.addAll(bing(q));
        all.addAll(wikipedia(wikiQuery(q)));
        List<Map<String, Object>> out = new ArrayList<>();
        for (Hit h : all.subList(0, Math.min(all.size(), 10))) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("url", h.url());
            m.put("articleLike", articleLike(h.url()));
            m.put("skipped", skipped(h.url()));
            if (h.url().contains("wikipedia.org/wiki/")) {
                m.put("kept", wikipediaPage(h, stems, stems, null).isPresent());
            } else {
                Optional<SafeFetcher.Page> p = fetcher.get(h.url(), 1_500_000, 7000);
                m.put("fetched", p.isPresent());
                if (p.isPresent()) {
                    String text = HtmlText.extract(p.get().body()).text();
                    m.put("textChars", text.length());
                    m.put("onTopic", onTopic(h.title() + "\n" + text, stems));
                }
            }
            out.add(m);
        }
        return out;
    }

    /** Which engines answer right now (for the status check). */
    public Map<String, Integer> probe(String q) {
        Map<String, Integer> m = new LinkedHashMap<>();
        m.put("bing", bing(q).size());
        m.put("bing-news", bingNews(q).size());
        m.put("duckduckgo", duckDuckGo(q).size());
        m.put("wikipedia", wikipedia(q).size());
        return m;
    }

    // ------------------------------------------------------------------ helpers

    private static <T> Optional<T> await(Future<T> f, long ms) {
        try {
            return Optional.ofNullable(f.get(ms, TimeUnit.MILLISECONDS));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return Optional.empty();
        } catch (Exception e) {
            f.cancel(true);
            return Optional.empty();
        }
    }

    private static String tag(String xml, String name) {
        Matcher m = Pattern.compile("(?s)<" + name + ">(.*?)</" + name + ">").matcher(xml);
        if (!m.find()) return "";
        String v = m.group(1).strip();
        if (v.startsWith("<![CDATA[")) v = v.substring(9, v.length() - (v.endsWith("]]>") ? 3 : 0));
        return v;
    }

    private static String emptyToNull(String s) {
        return s == null || s.isBlank() ? null : s.strip();
    }

    static String normalize(String url) {
        try {
            URI u = URI.create(url);
            if (u.getHost() == null) return null;
            String host = u.getHost().toLowerCase(Locale.ROOT).replaceFirst("^www\\.", "").replaceFirst("^m\\.", "");
            String path = u.getPath() == null ? "" : u.getPath().replaceAll("/+$", "");
            return host + path + (u.getQuery() == null ? "" : "?" + u.getQuery());
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    static String site(String url) {
        try {
            String h = URI.create(url).getHost();
            return h == null ? "" : h.toLowerCase(Locale.ROOT).replaceFirst("^www\\.", "");
        } catch (IllegalArgumentException e) {
            return "";
        }
    }

    /** Bing News wraps article links in a click-tracking URL; the real address is its url= parameter. */
    static String unwrapRedirect(String link) {
        try {
            URI u = URI.create(link);
            String host = u.getHost() == null ? "" : u.getHost();
            if (host.endsWith("bing.com") && u.getRawQuery() != null) {
                for (String part : u.getRawQuery().split("&")) {
                    if (part.startsWith("url=")) return URLDecoder.decode(part.substring(4), StandardCharsets.UTF_8);
                }
            }
        } catch (IllegalArgumentException ignored) {
            // keep as is
        }
        return link;
    }

    /** Pages that can hold an article — not home pages, portals, calendars or search pages. */
    static boolean articleLike(String url) {
        try {
            URI u = URI.create(url);
            String host = u.getHost() == null ? "" : u.getHost().toLowerCase(Locale.ROOT);
            String path = u.getPath() == null ? "" : u.getPath();
            if (path.isEmpty() || path.equals("/") || path.matches("/(index\\.\\w+|home|en|en-us|us|news)/?")) return false;
            if (host.startsWith("news.google.") || host.startsWith("calendar.") || host.contains("timeanddate.")
                    || host.startsWith("account.") || host.startsWith("accounts.") || host.startsWith("login.")
                    || host.startsWith("auth.") || host.startsWith("signin.")) return false;
            String lower = path.toLowerCase(Locale.ROOT);
            return !(lower.startsWith("/search") || lower.contains("/tag/") || lower.contains("/tags/") || lower.startsWith("/login")
                    || lower.startsWith("/signin") || lower.contains("/calendar") || lower.startsWith("/account")
                    || lower.contains("/download") || lower.startsWith("/cart") || lower.startsWith("/checkout"));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    private static boolean skipped(String url) {
        String s = site(url);
        for (String h : SKIP_HOSTS) if (s.equals(h) || s.endsWith("." + h)) return true;
        return false;
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }
}
