package com.nexus.web;

import org.springframework.stereotype.Component;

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
 * The latest headlines and live cricket scores, gathered from public
 * RSS feeds. The browser saves this every 30 minutes while online, so NEXUS can still answer
 * "score of ind vs sl" or "latest news" offline with the last saved copy (clearly marked with its time).
 * Nothing about the user is sent anywhere: the same feeds are fetched for everyone, and the result is
 * cached here for a few minutes.
 */
@Component
public class LiveNews {

    public record Score(String title, String link, String status, String published) {
    }

    public record Headline(String title, String source, String link, String topic, String published) {
    }

    public record Snapshot(Instant fetchedAt, List<Score> scores, List<Headline> headlines, List<CurrentFacts.Fact> facts,
                           List<CurrentFacts.History> history) {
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

    /**
     * City news: one Google News search per city (last day), so "today's bangalore news" works, offline too.
     * Each entry: topic name, Google News query, then every name people type for the city.
     */
    static final String[][] CITIES = {
            {"Bengaluru", "Bengaluru OR Bangalore", "bengaluru", "bangalore", "blr"},
            {"Chennai", "Chennai", "chennai", "madras"},
            {"Hyderabad", "Hyderabad", "hyderabad"},
            {"Mumbai", "Mumbai", "mumbai", "bombay"},
            {"Delhi", "Delhi", "delhi", "new delhi"},
            {"Kolkata", "Kolkata", "kolkata", "calcutta"},
            {"Pune", "Pune", "pune"},
    };
    private static final int CITY_HEADLINES = 15;

    /** The city topic a question is about ("bangalore news" → Bengaluru), or null. */
    static String[] cityIn(String paddedQuery) {
        for (String[] c : CITIES) {
            for (int i = 2; i < c.length; i++) if (paddedQuery.contains(" " + c[i] + " ")) return c;
        }
        return null;
    }
    private static final String[] SCORE_FEEDS = {
            "https://static.cricinfo.com/rss/livescores.xml",
            "https://www.espncricinfo.com/rss/livescores.xml",
    };
    private static final long CACHE_MS = 5 * 60_000L;

    private static final Pattern ITEM = Pattern.compile("(?is)<item\\b[^>]*>(.*?)</item>");
    private static final Pattern CDATA = Pattern.compile("(?s)<!\\[CDATA\\[(.*?)]]>");

    private final SafeFetcher fetcher;
    private volatile Snapshot cached;

    private final CurrentFacts currentFacts;

    public LiveNews(SafeFetcher fetcher, CurrentFacts currentFacts) {
        this.fetcher = fetcher;
        this.currentFacts = currentFacts;
    }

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
        CompletableFuture<List<CurrentFacts.Fact>> facts = CompletableFuture.supplyAsync(() -> {
            try {
                return currentFacts.facts();
            } catch (RuntimeException e) {
                return List.<CurrentFacts.Fact>of();
            }
        });
        List<CompletableFuture<List<Headline>>> topics = new ArrayList<>();
        for (String[] t : TOPICS) topics.add(CompletableFuture.supplyAsync(() -> headlines(t[0], t[1], 25)));
        for (String[] c : CITIES) {
            String url = GN + "/search?q=" + java.net.URLEncoder.encode(c[1] + " when:1d", java.nio.charset.StandardCharsets.UTF_8) + "&" + GN_TAIL;
            topics.add(CompletableFuture.supplyAsync(() -> headlines(c[0], url, CITY_HEADLINES)));
        }
        List<Headline> all = new ArrayList<>();
        Set<String> seen = new LinkedHashSet<>();
        for (CompletableFuture<List<Headline>> f : topics) {
            for (Headline h : f.join()) {
                if (seen.add(h.title().toLowerCase(Locale.ROOT))) all.add(h);
            }
        }
        List<CurrentFacts.Fact> f = facts.join();
        List<CurrentFacts.History> h;
        try {
            h = currentFacts.history();
        } catch (RuntimeException e) {
            h = List.of();
        }
        return new Snapshot(Instant.now(), scores.join(), all, f, h);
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

    private List<Headline> headlines(String topic, String url, int max) {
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
            if (out.size() >= max) break;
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

    // ------------------------------------------------------------------ questions about live events

    /** What the answer engine gets for a question about live scores or news. */
    public record LiveSource(String title, String url, String site, String passage, String published) {
    }

    private static final java.util.Map<String, String> TEAMS = java.util.Map.ofEntries(
            java.util.Map.entry("ind", "india"), java.util.Map.entry("india", "india"),
            java.util.Map.entry("sl", "sri lanka"), java.util.Map.entry("srilanka", "sri lanka"), java.util.Map.entry("lanka", "sri lanka"),
            java.util.Map.entry("aus", "australia"), java.util.Map.entry("australia", "australia"),
            java.util.Map.entry("eng", "england"), java.util.Map.entry("england", "england"),
            java.util.Map.entry("pak", "pakistan"), java.util.Map.entry("pakistan", "pakistan"),
            java.util.Map.entry("nz", "new zealand"), java.util.Map.entry("sa", "south africa"), java.util.Map.entry("rsa", "south africa"),
            java.util.Map.entry("wi", "west indies"), java.util.Map.entry("ban", "bangladesh"), java.util.Map.entry("bangladesh", "bangladesh"),
            java.util.Map.entry("afg", "afghanistan"), java.util.Map.entry("afghanistan", "afghanistan"),
            java.util.Map.entry("zim", "zimbabwe"), java.util.Map.entry("zimbabwe", "zimbabwe"),
            java.util.Map.entry("ire", "ireland"), java.util.Map.entry("ireland", "ireland"), java.util.Map.entry("nepal", "nepal"));
    private static final Pattern SCORE_Q = Pattern.compile("\\b(score|scores|scorecard|live|innings|wickets?|runs|overs?|cricket|odi|t20|test match|who won|who is winning|result)\\b");
    private static final Pattern VS_Q = Pattern.compile("\\b(vs|v|versus|against|match)\\b");
    private static final Pattern NEWS_Q = Pattern.compile("\\b(news|headlines?|breaking|latest|today|today's|tonight|yesterday|this week|right now|current affairs|happening)\\b");
    private static final Set<String> FILLER = new java.util.HashSet<>(java.util.Arrays.asList(("what is are was were the a an of on in at for to and or who did does do is it its me tell show give "
            + "please about current now how much many today todays latest news headlines headline live score scores scorecard match matches "
            + "vs v versus update updates breaking whats happening recent result results game innings runs wickets overs cricket won win "
            + "winner this week right yesterday tonight against").split(" ")));

    /** Live scores and headlines that bear on the question; empty when it is not about live events. */
    public List<LiveSource> forQuestion(String question) {
        String q = " " + question.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", " ").replaceAll("\\s+", " ").strip() + " ";
        Matcher year = Pattern.compile("\\b(1[89]\\d\\d|20\\d\\d)\\b").matcher(q);
        while (year.find()) {
            if (Integer.parseInt(year.group(1)) < java.time.Year.now().getValue()) return List.of(); // history, not live
        }
        List<String> teams = new ArrayList<>();
        for (var e : TEAMS.entrySet()) {
            if (q.contains(" " + e.getKey() + " ") && !teams.contains(e.getValue())) teams.add(e.getValue());
        }
        if (q.contains(" new zealand ") && !teams.contains("new zealand")) teams.add("new zealand");
        if (q.contains(" south africa ") && !teams.contains("south africa")) teams.add("south africa");
        if (q.contains(" west indies ") && !teams.contains("west indies")) teams.add("west indies");
        boolean scoreQ = SCORE_Q.matcher(q).find() || (teams.size() >= 2 && VS_Q.matcher(q).find());
        boolean newsQ = NEWS_Q.matcher(q).find();
        List<CurrentFacts.Fact> facts = matchFacts(q);
        if (!scoreQ && !newsQ && facts.isEmpty()) return List.of();
        Snapshot snap = snapshot();
        String when = snap.fetchedAt().toString();
        List<LiveSource> out = new ArrayList<>();
        if (!facts.isEmpty()) {
            StringBuilder f = new StringBuilder();
            for (CurrentFacts.Fact x : facts) f.append("- ").append(x.text()).append(" (").append(x.source()).append(")\n");
            out.add(new LiveSource("Current office holders", "https://www.wikidata.org/", "wikidata.org / wikipedia.org",
                    "Who holds these offices now (checked " + when + "):\n" + f, when));
        }
        if (!scoreQ && !newsQ) return out;
        if (scoreQ) {
            StringBuilder b = new StringBuilder();
            for (Score s : snap.scores()) {
                String t = s.title().toLowerCase(Locale.ROOT);
                if (teams.isEmpty() || teams.stream().allMatch(t::contains)) {
                    b.append("- ").append(s.title()).append(s.status().isBlank() ? "" : " (" + s.status() + ")").append('\n');
                }
            }
            if (b.length() > 0) {
                out.add(new LiveSource("Live cricket scores", "https://www.espncricinfo.com/live-cricket-score", "espncricinfo.com",
                        "Live scores from ESPNcricinfo, fetched " + when + " (\"*\" marks the team batting now; "
                                + "\"A 245/4 v B 300/7\" means A has 245 runs for 4 wickets):\n" + b, when));
            }
        }
        String[] city = cityIn(q);
        Set<String> cityWords = new java.util.HashSet<>();
        if (city != null) for (int i = 2; i < city.length; i++) cityWords.addAll(List.of(city[i].split(" ")));
        List<String> words = new ArrayList<>(teams);
        for (String w : q.strip().split(" ")) {
            if (w.length() > 2 && !FILLER.contains(w) && !TEAMS.containsKey(w) && !cityWords.contains(w)) words.add(w);
        }
        StringBuilder h = new StringBuilder();
        int n = 0;
        for (Headline x : snap.headlines()) {
            String t = x.title().toLowerCase(Locale.ROOT);
            boolean inCity = city == null || city[0].equals(x.topic()) || cityWords.stream().anyMatch(t::contains);
            boolean hit = inCity && (words.isEmpty()
                    ? (city != null || (scoreQ ? "Cricket".equals(x.topic()) : "Top stories".equals(x.topic())))
                    : words.stream().allMatch(t::contains));
            if (hit && n++ < 12) h.append("- ").append(x.title()).append(" (").append(x.source()).append(", ").append(x.topic()).append(")\n");
        }
        if (h.length() > 0) {
            out.add(new LiveSource("Latest headlines", "https://news.google.com/", "news.google.com",
                    "Headlines from Google News, fetched " + when + ":\n" + h, when));
        }
        return out;
    }

    private static final Pattern OFFICE_Q = Pattern.compile("\\b(president|prime minister|pm|chief minister|cm|minister|governor|chief justice|cji|speaker|pope|secretary general|king|queen|monarch|chancellor|premier|head of state|head of government|vice president|ceo|captain|chairman|chairperson|leader of the opposition|attorney general|army chief|chief of)\\b");
    private static final Set<String> FACT_FILLER = new java.util.HashSet<>(java.util.Arrays.asList(
            "who", "whos", "is", "are", "was", "the", "a", "an", "of", "current", "currently", "now", "present", "today", "name",
            "tell", "me", "what", "s", "in", "for", "our", "new", "latest", "please", "right", "2026", "this", "year"));

    /** Current office holders that answer the question ("who is the president of india", "cm of tamil nadu"). */
    public List<CurrentFacts.Fact> matchFacts(String normalizedQuestion) {
        String q = normalizedQuestion;
        if (!OFFICE_Q.matcher(q).find()) return List.of();
        List<String> words = new ArrayList<>();
        for (String w : q.strip().split(" ")) if (!w.isBlank() && !FACT_FILLER.contains(w)) words.add(expand(w));
        if (words.isEmpty()) return List.of();
        List<CurrentFacts.Fact> all;
        try {
            all = currentFacts.facts();
        } catch (RuntimeException e) {
            return List.of();
        }
        record Scored(CurrentFacts.Fact f, int extra) {
        }
        List<Scored> hits = new ArrayList<>();
        for (CurrentFacts.Fact f : all) {
            String title = " " + f.title().toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", " ") + " ";
            String hay = title + f.keywords().toLowerCase(Locale.ROOT) + " ";
            if (!words.stream().allMatch(w -> hay.contains(" " + w + " ") || hay.contains(" " + w))) continue;
            int extra = 0;
            for (String t : title.strip().split(" ")) if (!t.isBlank() && !"of".equals(t) && !"the".equals(t) && words.stream().noneMatch(w -> w.contains(t))) extra++;
            hits.add(new Scored(f, extra));
        }
        hits.sort(java.util.Comparator.comparingInt(Scored::extra));
        if (hits.isEmpty()) return List.of();
        int best = hits.get(0).extra();
        return hits.stream().filter(h -> h.extra() <= best).limit(3).map(Scored::f).toList();
    }

    private static String expand(String w) {
        return switch (w) {
            case "pm" -> "prime minister";
            case "cm" -> "chief minister";
            case "cji" -> "chief justice";
            case "vp" -> "vice president";
            case "us", "usa", "america", "american" -> "united states";
            case "uk", "britain", "british" -> "united kingdom";
            case "tn" -> "tamil nadu";
            case "un" -> "united nations";
            default -> w;
        };
    }
}
