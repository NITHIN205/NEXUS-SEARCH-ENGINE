package com.nexus.timeline;

import com.fasterxml.jackson.databind.JsonNode;
import com.nexus.ai.AiException;
import com.nexus.ai.LlmService;
import com.nexus.exception.InvalidRequestException;
import com.nexus.insights.InsightsService;
import com.nexus.vault.AuditService;
import com.nexus.vault.Scope;
import com.nexus.web.WebSearchService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Idea Evolution Timeline: shows how a concept, company or theory changed year by year.
 * <ol>
 *   <li>The AI divides the topic's history into eras and writes a search for each one.</li>
 *   <li>For each era NEXUS searches the web and reads pages, preferring passages that mention that era's years.</li>
 *   <li>The AI lists dated moments from those passages; each must quote its source word for word, and the year
 *       must appear in the quote or the passage. Anything that fails these checks is dropped.</li>
 * </ol>
 * Runs in the background; the page polls for progress.
 */
@Service
public class TimelineService {

    private static final Logger log = LoggerFactory.getLogger(TimelineService.class);
    private static final Pattern SRC = Pattern.compile("S?(\\d{1,2})");

    public record Source(int n, String url, String title, String site, String published, boolean snippetOnly) {
    }

    public record Event(String id, int year, String title, String what, String shift, int stance, int era,
                        Source source, String quote) {
    }

    public record Era(String label, int from, int to, String summary) {
    }

    public record Step(String kind, String text, Instant at) {
    }

    public record View(String id, String topic, String status, List<Step> steps, String kind, List<Era> eras,
                       List<Event> events, String arc, List<Integer> turningPoints, int removed, String model,
                       String error) {
    }

    private static final class Job {
        final String id = UUID.randomUUID().toString();
        final String topic;
        final Scope owner;
        final Instant created = Instant.now();
        final List<Step> steps = Collections.synchronizedList(new ArrayList<>());
        volatile String status = "RUNNING";
        volatile String kind;
        volatile List<Era> eras = List.of();
        volatile List<Event> events = List.of();
        volatile String arc;
        volatile List<Integer> turningPoints = List.of();
        volatile int removed;
        volatile String error;

        Job(String topic, Scope owner) {
            this.topic = topic;
            this.owner = owner;
        }

        void step(String kind, String text) {
            steps.add(new Step(kind, text, Instant.now()));
        }
    }

    private static final String PLAN = """
            You plan an "idea evolution timeline": how a concept, company, scientific theory or technology developed
            and how understanding or public opinion of it changed over time. Return ONLY JSON:
            {"topic":"canonical name","kind":"concept|company|theory|technology|person|movement|other",
             "eras":[{"label":"short era name","from":1936,"to":1956,"query":"web search query for this era"}]}
            4-6 consecutive eras from its origin to %d. Each query: 3-7 words that would find pages describing what
            happened and what people thought in that era (include the topic name and key terms of the era, not just years).
            If the topic is not a real idea with a history, return {"eras":[]}.
            """;

    private static final String EXTRACT = """
            You extract dated moments for an idea-evolution timeline of "%s", era "%s" (%d-%d), ONLY from the numbered
            sources. Return ONLY JSON:
            {"era_summary":"1-2 sentences: what changed in this era",
             "events":[{"year":1958,"title":"3-8 words","what":"what happened, 1-2 sentences",
                        "shift":"how understanding or opinion changed because of it, 1 sentence",
                        "stance":0,"source":"S2","quote":"an exact passage of 8-30 words copied word for word from that source"}]}
            Rules: up to 4 events, years between %d and %d, each stated in its source. "stance" is the tone toward the
            idea at that time as the source describes it: -2 hostile/rejected, -1 skeptical, 0 neutral, 1 positive,
            2 enthusiastic/mainstream. Copy quotes exactly; never invent facts. If the sources say nothing about this era,
            return {"era_summary":"","events":[]}.
            """;

    private static final String ARC = """
            Given a verified timeline of "%s", write how it evolved. Return ONLY JSON:
            {"arc":"3-4 sentences: the overall story of how understanding or opinion changed",
             "turning_points":[years of the 2-4 most important shifts, taken from the timeline]}
            Use only the events listed.
            """;

    private final LlmService llm;
    private final WebSearchService web;
    private final AuditService audit;
    private final ExecutorService workers = Executors.newFixedThreadPool(2, r -> {
        Thread t = new Thread(r, "nexus-timeline");
        t.setDaemon(true);
        return t;
    });
    private final Map<String, Job> jobs = Collections.synchronizedMap(new LinkedHashMap<>(16, 0.75f, false) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Job> eldest) {
            return size() > 80 || eldest.getValue().created.isBefore(Instant.now().minusSeconds(12 * 3600));
        }
    });
    /** Finished timelines are reused for 6 hours: the history of an idea does not change by the minute. */
    private final Map<String, Job> cache = Collections.synchronizedMap(new HashMap<>());

    public TimelineService(LlmService llm, WebSearchService web, AuditService audit) {
        this.llm = llm;
        this.web = web;
        this.audit = audit;
    }

    public View start(String rawTopic) {
        Scope scope = Scope.current();
        if (scope.privateMode()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "PRIVATE_MODE",
                    "The evolution timeline searches the web with the AI service. Turn off private mode to use it.");
        }
        if (!llm.isConfigured()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED", "NEXUS AI is not configured.");
        }
        String topic = rawTopic == null ? "" : rawTopic.replaceAll("\\s+", " ").strip();
        if (topic.length() < 2) throw new InvalidRequestException("Type a concept, company or theory, e.g. \"artificial intelligence\".");
        if (topic.length() > 120) throw new InvalidRequestException("Keep the topic under 120 characters.");
        String key = topic.toLowerCase(Locale.ROOT);
        Job cached = cache.get(key);
        if (cached != null && "DONE".equals(cached.status) && cached.created.isAfter(Instant.now().minusSeconds(6 * 3600))) {
            jobs.put(cached.id, cached);
            return view(cached);
        }
        long running = jobs.values().stream().filter(j -> "RUNNING".equals(j.status) && sameOwner(j.owner, scope)).count();
        if (running >= 2) throw new InvalidRequestException("Two timelines are already being built. Wait for one to finish.");
        Job job = new Job(topic, scope);
        jobs.put(job.id, job);
        audit.record("TIMELINE", null, topic);
        job.step("start", "Tracing how \"" + topic + "\" evolved…");
        workers.submit(scope.wrap(() -> run(job)));
        return view(job);
    }

    public View get(String id) {
        Job job = jobs.get(id);
        if (job == null) throw new InvalidRequestException("That timeline was not found (timelines are kept for a few hours).");
        return view(job);
    }

    private static boolean sameOwner(Scope a, Scope b) {
        return Objects.equals(a.workspaceId(), b.workspaceId()) && Objects.equals(a.userId(), b.userId());
    }

    private View view(Job j) {
        List<Step> steps;
        synchronized (j.steps) {
            steps = List.copyOf(j.steps);
        }
        return new View(j.id, j.topic, j.status, steps, j.kind, j.eras, j.events, j.arc, j.turningPoints, j.removed,
                llm.model(), j.error);
    }

    // ------------------------------------------------------------------ pipeline

    private void run(Job job) {
        try {
            int now = LocalDate.now(ZoneOffset.UTC).getYear();
            job.step("plan", "Dividing its history into eras…");
            JsonNode plan = json(PLAN.formatted(now), "Topic: " + job.topic);
            job.kind = plan.path("kind").asText("concept");
            String topicName = plan.path("topic").asText(job.topic).strip();
            List<Era> planned = new ArrayList<>();
            List<String> queries = new ArrayList<>();
            for (JsonNode e : plan.path("eras")) {
                int from = e.path("from").asInt(0), to = e.path("to").asInt(0);
                if (from < 1000 || to < from || to > now + 1) continue;
                planned.add(new Era(clean(e.path("label").asText("Era"), 40), from, to, ""));
                queries.add(clean(e.path("query").asText(topicName), 100));
                if (planned.size() >= 6) break;
            }
            if (planned.isEmpty()) {
                fail(job, "NEXUS couldn't find a history to trace for \"" + job.topic + "\". Try a concept, company or theory.");
                return;
            }
            job.step("plan", "Eras: " + String.join(" · ", planned.stream().map(e -> e.label() + " (" + e.from() + "–" + e.to() + ")").toList()));

            List<Era> eras = new ArrayList<>();
            List<Event> events = new ArrayList<>();
            Map<String, Integer> sourceNumbers = new LinkedHashMap<>();
            int removed = 0;
            for (int i = 0; i < planned.size(); i++) {
                Era era = planned.get(i);
                job.step("search", "Researching " + era.label() + " (" + era.from() + "–" + era.to() + "): " + queries.get(i));
                List<WebSearchService.WebSource> found = web.research(List.of(queries.get(i)), topicName + " " + era.label(), 4, false,
                        s -> { }, new int[]{era.from(), era.to()});
                if (found.isEmpty()) {
                    job.step("search", "No usable pages for " + era.label() + ".");
                    eras.add(era);
                    continue;
                }
                StringBuilder prompt = new StringBuilder("Sources:\n");
                for (int k = 0; k < found.size(); k++) {
                    WebSearchService.WebSource w = found.get(k);
                    prompt.append("[S").append(k + 1).append("] ").append(w.title()).append(" — ").append(w.site());
                    if (w.published() != null) prompt.append(" (published ").append(w.published()).append(')');
                    prompt.append('\n').append(w.passage()).append("\n\n");
                }
                JsonNode out;
                try {
                    out = json(EXTRACT.formatted(topicName, era.label(), era.from(), era.to(), era.from(), era.to()), prompt.toString());
                } catch (AiException e) {
                    if ("AI_RATE_LIMITED".equals(e.getError())) throw e;
                    job.step("search", "Skipped " + era.label() + ": " + e.getMessage());
                    eras.add(era);
                    continue;
                }
                int kept = 0;
                for (JsonNode ev : out.path("events")) {
                    Event checked = verify(ev, found, era, i, sourceNumbers);
                    if (checked == null) {
                        removed++;
                        continue;
                    }
                    events.add(checked);
                    kept++;
                    if (kept >= 4) break;
                }
                eras.add(new Era(era.label(), era.from(), era.to(), clean(out.path("era_summary").asText(""), 400)));
                job.eras = List.copyOf(eras);
                job.events = sorted(events);
                job.removed = removed;
                job.step("search", era.label() + ": " + kept + " verified moment(s) from " + found.size() + " page(s).");
            }
            job.eras = List.copyOf(eras);
            job.events = sorted(events);
            job.removed = removed;
            if (events.isEmpty()) {
                fail(job, "NEXUS read pages for every era but couldn't verify any dated moment. Try a broader topic name.");
                return;
            }
            job.step("write", "Summarising how it changed…");
            StringBuilder list = new StringBuilder();
            for (Event e : job.events) list.append(e.year()).append(": ").append(e.title()).append(" — ").append(e.shift()).append('\n');
            try {
                JsonNode arc = json(ARC.formatted(topicName), list.toString());
                job.arc = clean(arc.path("arc").asText(""), 900);
                List<Integer> tps = new ArrayList<>();
                Set<Integer> years = new java.util.HashSet<>();
                for (Event e : job.events) years.add(e.year());
                for (JsonNode y : arc.path("turning_points")) if (years.contains(y.asInt()) && !tps.contains(y.asInt())) tps.add(y.asInt());
                job.turningPoints = tps;
            } catch (RuntimeException e) {
                log.warn("Timeline arc failed: {}", e.getMessage());
            }
            job.status = "DONE";
            job.step("done", job.events.size() + " verified moments across " + eras.size() + " eras"
                    + (removed > 0 ? " · " + removed + " unverifiable claim(s) removed" : ""));
            cache.put(job.topic.toLowerCase(Locale.ROOT), job);
        } catch (AiException e) {
            fail(job, e.getMessage());
        } catch (RuntimeException e) {
            log.warn("Timeline {} failed", job.id, e);
            fail(job, "The timeline could not be built: " + e.getMessage());
        }
    }

    /** Keeps an event only if its quote is really in the cited page and its year is stated there. */
    static Event verify(JsonNode ev, List<WebSearchService.WebSource> found, Era era, int eraIndex, Map<String, Integer> sourceNumbers) {
        int year = ev.path("year").asInt(0);
        if (year < era.from() - 1 || year > era.to() + 1) return null;
        Matcher m = SRC.matcher(ev.path("source").asText(""));
        if (!m.find()) return null;
        int idx = Integer.parseInt(m.group(1)) - 1;
        if (idx < 0 || idx >= found.size()) return null;
        WebSearchService.WebSource w = found.get(idx);
        String quote = clean(ev.path("quote").asText(""), 400);
        if (!InsightsService.quoted(quote, w.passage())) return null;
        String y = String.valueOf(year);
        String decade = (year / 10 * 10) + "s";
        if (!(quote.contains(y) || w.passage().contains(y) || w.passage().contains(decade))) return null;
        String title = clean(ev.path("title").asText(""), 90);
        String what = clean(ev.path("what").asText(""), 400);
        if (title.isEmpty() || what.isEmpty()) return null;
        int n = sourceNumbers.computeIfAbsent(w.url(), u -> sourceNumbers.size() + 1);
        int stance = Math.max(-2, Math.min(2, ev.path("stance").asInt(0)));
        return new Event(year + "-" + Integer.toHexString((title + w.url()).hashCode()), year, title, what,
                clean(ev.path("shift").asText(""), 300), stance, eraIndex,
                new Source(n, w.url(), w.title(), w.site(), w.published(), w.snippetOnly()), quote);
    }

    private static List<Event> sorted(List<Event> events) {
        List<Event> s = new ArrayList<>(events);
        s.sort((a, b) -> a.year() != b.year() ? Integer.compare(a.year(), b.year()) : a.title().compareTo(b.title()));
        // The same moment found on two pages is shown once.
        List<Event> out = new ArrayList<>();
        Set<String> seen = new java.util.HashSet<>();
        for (Event e : s) if (seen.add(e.year() + "|" + e.title().toLowerCase(Locale.ROOT))) out.add(e);
        return out;
    }

    private JsonNode json(String system, String prompt) {
        try {
            return llm.generateJson(system, prompt, 0.2);
        } catch (AiException e) {
            if (!"AI_BAD_FORMAT".equals(e.getError())) throw e;
            return llm.generateJson(system, prompt, 0.1);
        }
    }

    private void fail(Job job, String message) {
        job.error = message;
        job.status = "FAILED";
        job.step("error", message);
    }

    private static String clean(String s, int max) {
        String t = s == null ? "" : s.replaceAll("\\s+", " ").strip();
        return t.length() > max ? t.substring(0, max).strip() + "…" : t;
    }
}
