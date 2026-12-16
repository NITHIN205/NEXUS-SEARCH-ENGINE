package com.nexus.web;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.stereotype.Component;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.regex.Pattern;

/**
 * Who holds important offices right now (presidents, prime ministers, chief ministers, chief justice…), so
 * NEXUS can answer "who is the president of India" offline from a copy saved while online.
 * Sources: Wikidata (heads of state and government of every country, chief ministers of Indian states) and
 * the opening paragraphs of Wikipedia's articles about key offices, which name the current holder.
 * Refreshed every 6 hours; if a refresh fails, the previous copy is kept.
 */
@Component
public class CurrentFacts {

    /** One fact: the office it is about, extra words people use for it, and a sentence that answers it. */
    public record Fact(String title, String keywords, String text, String source) {
    }

    /** Everyone who held an office, in order, for "first", "previous", "who was PM in 1990"… */
    public record Term(String person, String ordinal, String start, String end) {
    }

    public record History(String office, List<Term> terms) {
    }

    private static final String HISTORY = """
            SELECT ?name ?personLabel ?ord ?start ?end WHERE {
             VALUES ?name { "President of India"@en "Prime Minister of India"@en "Vice President of India"@en "Chief Justice of India"@en
                            "Governor of the Reserve Bank of India"@en "Chief Minister of Tamil Nadu"@en "Chief Minister of Kerala"@en
                            "Chief Minister of Karnataka"@en "Chief Minister of Andhra Pradesh"@en "Chief Minister of Maharashtra"@en
                            "Chief Minister of Delhi"@en "Speaker of the Lok Sabha"@en "President of the United States"@en
                            "Prime Minister of the United Kingdom"@en "Secretary-General of the United Nations"@en }
             ?office rdfs:label ?name . FILTER EXISTS { ?office wdt:P1308 ?any }
             ?person p:P39 ?st . ?st ps:P39 ?office ; wikibase:rank ?rk . FILTER(?rk != wikibase:DeprecatedRank)
             OPTIONAL { ?st pq:P1545 ?ord } OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end }
             SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". } }""";

    private volatile List<History> history = List.of();

    public List<History> history() {
        facts(); // refreshed together
        return history;
    }

    private List<History> loadHistory() {
        JsonNode rows = sparql(HISTORY);
        if (rows == null) return List.of();
        Map<String, List<Term>> by = new LinkedHashMap<>();
        java.util.Set<String> seen = new java.util.HashSet<>();
        for (JsonNode r : rows) {
            String office = r.path("name").path("value").asText("");
            String person = v(r, "personLabel");
            String start = v(r, "start");
            if (office.isBlank() || person.isBlank() || start.isBlank()) continue;
            if (!seen.add(office + "|" + person + "|" + start)) continue;
            by.computeIfAbsent(office, k -> new ArrayList<>()).add(new Term(person, v(r, "ord"), start.substring(0, 10),
                    v(r, "end").isBlank() ? "" : v(r, "end").substring(0, 10)));
        }
        List<History> out = new ArrayList<>();
        for (var e : by.entrySet()) {
            List<Term> terms = new ArrayList<>(e.getValue());
            terms.sort(java.util.Comparator.comparing(Term::start));
            if (terms.size() >= 2) out.add(new History(e.getKey(), terms));
        }
        return out;
    }

    private static final String WDQS = "https://query.wikidata.org/sparql?format=json&query=";
    private static final String WIKI = "https://en.wikipedia.org/w/api.php?format=json&formatversion=2&action=query&prop=extracts"
            + "&exintro=1&explaintext=1&redirects=1&exlimit=20&titles=";
    private static final long CACHE_MS = 6 * 3600_000L;

    private static final String COUNTRIES = """
            SELECT ?countryLabel ?hosOfficeLabel ?hosLabel ?r1 ?t1 ?hogOfficeLabel ?hogLabel ?r2 ?t2 WHERE {
             ?country wdt:P31 wd:Q3624078 . FILTER NOT EXISTS { ?country wdt:P576 ?gone }
             OPTIONAL { ?country p:P35 ?s1 . ?s1 ps:P35 ?hos ; wikibase:rank ?r1 . FILTER(?r1 != wikibase:DeprecatedRank)
                        FILTER NOT EXISTS { ?s1 pq:P582 ?e1 } FILTER NOT EXISTS { ?hos wdt:P570 ?d1 } OPTIONAL { ?s1 pq:P580 ?t1 } }
             OPTIONAL { ?country wdt:P1906 ?hosOffice }
             OPTIONAL { ?country p:P6 ?s2 . ?s2 ps:P6 ?hog ; wikibase:rank ?r2 . FILTER(?r2 != wikibase:DeprecatedRank)
                        FILTER NOT EXISTS { ?s2 pq:P582 ?e2 } FILTER NOT EXISTS { ?hog wdt:P570 ?d2 } OPTIONAL { ?s2 pq:P580 ?t2 } }
             OPTIONAL { ?country wdt:P1313 ?hogOffice }
             SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". } }""";

    private static final String INDIAN_STATES = """
            SELECT ?placeLabel ?officeLabel ?holderLabel ?r ?t WHERE {
             { ?place wdt:P31 wd:Q12443800 } UNION { ?place wdt:P31 wd:Q467745 }
             ?place p:P6 ?s . ?s ps:P6 ?holder ; wikibase:rank ?r . FILTER(?r != wikibase:DeprecatedRank)
             FILTER NOT EXISTS { ?s pq:P582 ?e } FILTER NOT EXISTS { ?holder wdt:P570 ?d } OPTIONAL { ?s pq:P580 ?t }
             OPTIONAL { ?place wdt:P1313 ?office }
             SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". } }""";

    /** Wikipedia articles whose opening paragraphs name the current holder. */
    private static final List<String> OFFICES = List.of(
            "President of India", "Prime Minister of India", "Vice President of India", "Chief Justice of India",
            "Speaker of the Lok Sabha", "Governor of the Reserve Bank of India", "Chief Election Commissioner of India",
            "Chief of the Army Staff (India)", "Chief of Defence Staff (India)", "Minister of Finance (India)",
            "Minister of Home Affairs (India)", "Minister of External Affairs (India)", "Minister of Defence (India)",
            "Minister of Education (India)", "Minister of Railways (India)", "Leader of the Opposition in the Lok Sabha",
            "Chairman of the Rajya Sabha", "Attorney General of India", "National Security Advisor (India)",
            "Chief Minister of Tamil Nadu", "Governor of Tamil Nadu", "Chief Minister of Kerala", "Chief Minister of Karnataka",
            "President of the United States", "Vice President of the United States", "Prime Minister of the United Kingdom",
            "Secretary-General of the United Nations", "Pope", "President of Russia", "President of China",
            "Prime Minister of Pakistan", "President of France", "Chancellor of Germany", "Prime Minister of Japan",
            "Prime Minister of Australia", "Prime Minister of Canada", "President of the European Commission",
            "Chief Executive Officer of Google", "Chief Executive Officer of Microsoft", "Chief Executive Officer of Apple",
            "Captain of the India national cricket team", "Chairman of ISRO", "President of the Board of Control for Cricket in India");
    /** Sentences that name the current holder ("The current incumbent is…", "…is the 15th and current…"). */
    private static final Pattern INCUMBENT = Pattern.compile("(?i)\\b(current|incumbent)\\b");
    private static final Pattern INCUMBENT_WEAK = Pattern.compile("(?i)\\b(took office|sworn in|assumed office|is the \\d+(st|nd|rd|th))\\b");

    private final SafeFetcher fetcher;
    private final ObjectMapper json = new ObjectMapper();
    private volatile List<Fact> cached = List.of();
    private volatile long cachedAt;

    public CurrentFacts(SafeFetcher fetcher) {
        this.fetcher = fetcher;
    }

    public List<Fact> facts() {
        if (System.currentTimeMillis() - cachedAt < CACHE_MS && !cached.isEmpty()) return cached;
        synchronized (this) {
            if (System.currentTimeMillis() - cachedAt < CACHE_MS && !cached.isEmpty()) return cached;
            CompletableFuture<List<Fact>> countries = CompletableFuture.supplyAsync(this::countries);
            CompletableFuture<List<Fact>> states = CompletableFuture.supplyAsync(this::indianStates);
            CompletableFuture<List<Fact>> offices = CompletableFuture.supplyAsync(this::offices);
            CompletableFuture<List<History>> past = CompletableFuture.supplyAsync(this::loadHistory);
            List<Fact> all = new ArrayList<>();
            all.addAll(offices.join());
            all.addAll(states.join());
            all.addAll(countries.join());
            List<History> h = past.join();
            if (!h.isEmpty()) history = List.copyOf(h);
            if (all.size() > 20 || cached.isEmpty()) {
                cached = List.copyOf(all);
                cachedAt = System.currentTimeMillis();
            } else {
                cachedAt = System.currentTimeMillis() - CACHE_MS + 15 * 60_000L; // try again in 15 minutes
            }
            return cached;
        }
    }

    // ------------------------------------------------------------------ Wikidata

    private JsonNode sparql(String query) {
        String url = WDQS + URLEncoder.encode(query, StandardCharsets.UTF_8);
        try {
            return fetcher.get(url, 4_000_000, 25000).map(p -> {
                try {
                    return json.readTree(p.body()).path("results").path("bindings");
                } catch (Exception e) {
                    return null;
                }
            }).orElse(null);
        } catch (RuntimeException e) {
            return null;
        }
    }

    private static String v(JsonNode row, String name) {
        String s = row.path(name).path("value").asText("");
        // An item without an English name comes back as its id ("Q528496") or a blank-node URL: skip it.
        return s.matches("Q\\d+") || s.startsWith("http") ? "" : s;
    }

    /** Candidates for one office: preferred-rank ones win, then the latest start date; otherwise unclear. */
    private static final class Pick {
        final Map<String, String[]> c = new LinkedHashMap<>(); // name -> [rank, start]

        void add(String name, String rank, String start) {
            if (!name.isBlank()) c.putIfAbsent(name, new String[]{rank, start});
        }

        List<String> best() {
            if (c.size() <= 1) return new ArrayList<>(c.keySet());
            List<String> preferred = c.entrySet().stream().filter(e -> e.getValue()[0].endsWith("PreferredRank")).map(Map.Entry::getKey).toList();
            if (!preferred.isEmpty()) return preferred;
            String latest = null;
            String when = "";
            for (var e : c.entrySet()) {
                String s = e.getValue()[1];
                if (s.compareTo(when) > 0) {
                    when = s;
                    latest = e.getKey();
                }
            }
            // The most recent start date wins (an old holder whose end date was never filled in is ignored).
            // Several holders and no dates at all (e.g. joint offices): keep them all.
            return latest == null ? new ArrayList<>(c.keySet()) : List.of(latest);
        }
    }

    private List<Fact> countries() {
        JsonNode rows = sparql(COUNTRIES);
        if (rows == null) return List.of();
        Map<String, Pick[]> by = new LinkedHashMap<>();
        Map<String, String[]> officeNames = new LinkedHashMap<>();
        for (JsonNode r : rows) {
            String country = v(r, "countryLabel");
            if (country.isBlank()) continue;
            Pick[] p = by.computeIfAbsent(country, k -> new Pick[]{new Pick(), new Pick()});
            p[0].add(v(r, "hosLabel"), v(r, "r1"), v(r, "t1"));
            p[1].add(v(r, "hogLabel"), v(r, "r2"), v(r, "t2"));
            officeNames.computeIfAbsent(country, k -> new String[]{v(r, "hosOfficeLabel"), v(r, "hogOfficeLabel")});
        }
        List<Fact> out = new ArrayList<>();
        for (var e : by.entrySet()) {
            String country = e.getKey();
            String[] offices = officeNames.get(country);
            List<String> hos = e.getValue()[0].best();
            List<String> hog = e.getValue()[1].best();
            if (!hos.isEmpty()) {
                String office = offices[0].isBlank() ? "head of state of " + country : offices[0];
                out.add(new Fact(office, country + " head of state president king queen monarch",
                        String.join(" and ", hos) + (hos.size() > 1 ? " are " : " is ") + "the " + office + " (head of state of " + country + ").", "Wikidata"));
            }
            if (!hog.isEmpty() && !(hog.equals(hos) && offices[1].equals(offices[0]))) {
                String office = offices[1].isBlank() ? "head of government of " + country : offices[1];
                out.add(new Fact(office, country + " head of government prime minister premier chancellor",
                        String.join(" and ", hog) + (hog.size() > 1 ? " are " : " is ") + "the " + office + " (head of government of " + country + ").", "Wikidata"));
            }
        }
        return out;
    }

    private List<Fact> indianStates() {
        JsonNode rows = sparql(INDIAN_STATES);
        if (rows == null) return List.of();
        Map<String, Pick> by = new LinkedHashMap<>();
        Map<String, String> office = new LinkedHashMap<>();
        for (JsonNode r : rows) {
            String place = v(r, "placeLabel");
            if (place.isBlank()) continue;
            by.computeIfAbsent(place, k -> new Pick()).add(v(r, "holderLabel"), v(r, "r"), v(r, "t"));
            String o = v(r, "officeLabel");
            if (!o.isBlank()) office.putIfAbsent(place, o);
        }
        List<Fact> out = new ArrayList<>();
        for (var e : by.entrySet()) {
            List<String> who = e.getValue().best();
            if (who.isEmpty() || who.size() > 1) continue; // unclear: leave it to the Wikipedia articles
            String place = e.getKey().replace("National Capital Territory of ", "");
            String o = office.getOrDefault(e.getKey(), "Chief Minister of " + place);
            o = o.substring(0, 1).toUpperCase(Locale.ROOT) + o.substring(1).replace("Chief minister", "Chief Minister");
            out.add(new Fact(o, place + " chief minister cm india state", who.get(0) + " is the " + o + ".", "Wikidata"));
        }
        return out;
    }

    // ------------------------------------------------------------------ Wikipedia

    private List<Fact> offices() {
        List<Fact> out = new ArrayList<>();
        for (int i = 0; i < OFFICES.size(); i += 20) {
            List<String> batch = OFFICES.subList(i, Math.min(OFFICES.size(), i + 20));
            String url = WIKI + URLEncoder.encode(String.join("|", batch), StandardCharsets.UTF_8);
            try {
                JsonNode pages = fetcher.get(url, 3_000_000, 20000).map(p -> {
                    try {
                        return json.readTree(p.body()).path("query").path("pages");
                    } catch (Exception e) {
                        return null;
                    }
                }).orElse(null);
                if (pages == null) continue;
                for (JsonNode page : pages) {
                    String title = page.path("title").asText("");
                    String extract = page.path("extract").asText("");
                    if (title.isBlank() || extract.isBlank()) continue;
                    List<String> keep = new ArrayList<>();
                    // Split into sentences, but not after initials ("C. Joseph Vijay", "D. K. Shivakumar") or "St.", "Dr.", "Mr.".
                    String[] sentences = extract.replace("\n", " ").split("(?<=[.!?])(?<!\\b[A-Z]\\.)(?<!\\b(?:St|Dr|Mr|Ms|Mrs|Jr|Sr)\\.)\\s+(?=[A-Z\"'(])");
                    for (Pattern p : List.of(INCUMBENT, INCUMBENT_WEAK)) {
                        for (String sentence : sentences) {
                            if (keep.size() < 2 && p.matcher(sentence).find() && sentence.length() < 400 && !keep.contains(sentence.strip())) {
                                keep.add(sentence.strip());
                            }
                        }
                        if (!keep.isEmpty()) break;
                    }
                    if (keep.isEmpty()) continue;
                    out.add(new Fact(title, aliases(title), String.join(" ", keep), "Wikipedia"));
                }
            } catch (RuntimeException e) {
                // skip this batch
            }
        }
        return out;
    }

    private static String aliases(String title) {
        String t = title.toLowerCase(Locale.ROOT);
        StringBuilder b = new StringBuilder();
        if (t.contains("prime minister")) b.append(" pm");
        if (t.contains("chief minister")) b.append(" cm");
        if (t.contains("chief justice")) b.append(" cji");
        if (t.contains("reserve bank")) b.append(" rbi");
        if (t.contains("united states")) b.append(" us usa america american");
        if (t.contains("united kingdom")) b.append(" uk britain british england");
        if (t.contains("united nations")) b.append(" un");
        if (t.contains("chief executive officer")) b.append(" ceo");
        if (t.contains("board of control for cricket")) b.append(" bcci");
        if (t.contains("cricket team")) b.append(" cricket captain");
        if (t.contains("isro")) b.append(" isro");
        return b.toString().strip();
    }

    Instant cachedAt() {
        return Instant.ofEpochMilli(cachedAt);
    }
}
