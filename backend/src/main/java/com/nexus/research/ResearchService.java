package com.nexus.research;

import com.fasterxml.jackson.databind.JsonNode;
import com.nexus.ai.AiException;
import com.nexus.ai.EvidenceRetriever;
import com.nexus.ai.LlmService;
import com.nexus.dto.SearchRequest;
import com.nexus.dto.SearchResponse;
import com.nexus.dto.SearchResultDto;
import com.nexus.entity.DocumentContent;
import com.nexus.exception.InvalidRequestException;
import com.nexus.indexing.TextProcessor;
import com.nexus.repository.DocumentContentRepository;
import com.nexus.service.SearchService;
import com.nexus.vault.AuditService;
import com.nexus.vault.Scope;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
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
 * Research agent: given a goal ("prepare me for the DBMS viva") it plans its own searches, reads the best
 * pages, looks for gaps, searches again, and writes a report in which every claim cites a numbered page
 * of the user's own documents. Runs in the background; the UI polls for live steps.
 */
@Service
public class ResearchService {

    private static final Logger log = LoggerFactory.getLogger(ResearchService.class);
    private static final int MAX_SOURCES = 22;
    private static final int PER_QUERY_DOCS = 3;
    private static final Pattern CITE = Pattern.compile("\\[(\\d{1,2})]");

    public record Source(int n, long documentId, String title, String filename, Integer page, String passage) {
    }

    public record Step(String kind, String text, Instant at) {
    }

    public record JobView(String id, String goal, String status, List<Step> steps, String title, String report,
                          List<Source> sources, List<Integer> cited, String error, String model) {
    }

    private static final class Job {
        final String id = UUID.randomUUID().toString();
        final String goal;
        final Scope owner;
        final Instant created = Instant.now();
        final List<Step> steps = Collections.synchronizedList(new ArrayList<>());
        volatile String status = "RUNNING";
        volatile String title;
        volatile String report;
        volatile List<Source> sources = List.of();
        volatile List<Integer> cited = List.of();
        volatile String error;

        Job(String goal, Scope owner) {
            this.goal = goal;
            this.owner = owner;
        }

        void step(String kind, String text) {
            steps.add(new Step(kind, text, Instant.now()));
        }
    }

    private static final String PLAN = """
            You are a research agent working ONLY from a student's own uploaded notes. Given their goal, plan the
            searches you will run over the notes. Return JSON:
            {"title":"short report title","queries":["search query", ...]}
            4-6 queries, each 2-6 words, covering the distinct sub-topics the goal needs (definitions, how it works,
            types, examples, comparisons, common pitfalls). Use the vocabulary a textbook would use.
            """;

    private static final String REFLECT = """
            You are a research agent. Below are the goal and short previews of the passages found so far in the
            student's notes. Decide what important sub-topics for the goal are still missing or thin.
            Return JSON: {"gaps":["missing sub-topic", ...],"queries":["new search query", ...]}
            Up to 3 new queries (2-6 words each) that are DIFFERENT from the ones already run. Empty lists if covered.
            """;

    private static final String WRITE = """
            You write a study report for a student using ONLY the numbered sources (pages of their own notes).
            Rules:
            - Markdown. Start with a 2-3 sentence overview, then "##" sections by sub-topic.
            - Every factual sentence ends with citations like [3] or [2][5] pointing to the sources it comes from.
              Never cite a number that is not in the list. Never add facts that are not in the sources.
            - Explain simply and clearly, like a good teacher; use short bullet lists where they help.
            - If the goal is exam, viva or interview preparation, add a section "## Likely questions" with 6-10
              questions and a short cited answer to each.
            - End with "## What your notes don't cover": honest gaps (no citations needed there).
            """;

    private final LlmService llm;
    private final SearchService search;
    private final DocumentContentRepository contents;
    private final EvidenceRetriever evidence;
    private final TextProcessor textProcessor;
    private final AuditService audit;
    private final ExecutorService workers = Executors.newFixedThreadPool(2, r -> {
        Thread t = new Thread(r, "nexus-research");
        t.setDaemon(true);
        return t;
    });
    private final Map<String, Job> jobs = Collections.synchronizedMap(new LinkedHashMap<>(16, 0.75f, false) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Job> eldest) {
            return size() > 60 || eldest.getValue().created.isBefore(Instant.now().minusSeconds(6 * 3600));
        }
    });

    public ResearchService(LlmService llm, SearchService search, DocumentContentRepository contents,
                           EvidenceRetriever evidence, TextProcessor textProcessor, AuditService audit) {
        this.llm = llm;
        this.search = search;
        this.contents = contents;
        this.evidence = evidence;
        this.textProcessor = textProcessor;
        this.audit = audit;
    }

    public JobView start(String rawGoal) {
        Scope scope = Scope.current();
        if (scope.privateMode()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "PRIVATE_MODE",
                    "The research agent needs the AI service. Turn off private mode to use it.");
        }
        if (!llm.isConfigured()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED", "NEXUS AI is not configured.");
        }
        String goal = rawGoal == null ? "" : rawGoal.replaceAll("\\s+", " ").strip();
        if (goal.length() < 4) throw new InvalidRequestException("Tell the research agent a goal, e.g. \"prepare me for the DBMS viva\".");
        if (goal.length() > 300) throw new InvalidRequestException("Keep the goal under 300 characters.");
        long running = jobs.values().stream().filter(j -> "RUNNING".equals(j.status) && sameOwner(j.owner, scope)).count();
        if (running >= 2) throw new InvalidRequestException("Two research jobs are already running. Wait for one to finish.");
        Job job = new Job(goal, scope);
        jobs.put(job.id, job);
        audit.record("RESEARCH", null, goal);
        job.step("start", "Goal received: " + goal);
        workers.submit(scope.wrap(() -> run(job)));
        return view(job);
    }

    public JobView get(String id) {
        Job job = jobs.get(id);
        if (job == null || !sameOwner(job.owner, Scope.current())) {
            throw new InvalidRequestException("That research job was not found (jobs are kept for a few hours).");
        }
        return view(job);
    }

    private static boolean sameOwner(Scope a, Scope b) {
        return Objects.equals(a.workspaceId(), b.workspaceId()) && Objects.equals(a.userId(), b.userId());
    }

    private JobView view(Job j) {
        List<Step> steps;
        synchronized (j.steps) {
            steps = List.copyOf(j.steps);
        }
        return new JobView(j.id, j.goal, j.status, steps, j.title, j.report, j.sources, j.cited, j.error, llm.model());
    }

    // ------------------------------------------------------------------ the agent loop

    private void run(Job job) {
        try {
            List<Source> sources = new ArrayList<>();
            Set<String> seen = new HashSet<>();
            Set<String> ran = new LinkedHashSet<>();

            job.step("plan", "Planning the research…");
            JsonNode plan = json(PLAN, "Goal: " + job.goal);
            job.title = clean(plan.path("title").asText(""), 90);
            List<String> queries = strings(plan.path("queries"), 6);
            if (queries.isEmpty()) queries = List.of(job.goal);
            job.step("plan", "Plan: " + String.join(" · ", queries));

            for (String q : queries) gather(job, q, sources, seen, ran);

            if (sources.size() < MAX_SOURCES) {
                job.step("reflect", "Checking what is still missing…");
                StringBuilder preview = new StringBuilder("Goal: ").append(job.goal).append("\nQueries already run: ")
                        .append(String.join("; ", ran)).append("\n\nPassages found:\n");
                for (Source s : sources) {
                    preview.append("- ").append(s.title()).append(s.page() != null ? " p." + s.page() : "").append(": ")
                            .append(clean(s.passage(), 160)).append('\n');
                }
                if (sources.isEmpty()) preview.append("(none)\n");
                JsonNode reflect = json(REFLECT, preview.toString());
                List<String> gaps = strings(reflect.path("gaps"), 5);
                List<String> more = strings(reflect.path("queries"), 3);
                job.step("reflect", gaps.isEmpty() ? "Coverage looks complete." : "Gaps found: " + String.join(" · ", gaps));
                for (String q : more) gather(job, q, sources, seen, ran);
            }

            if (sources.isEmpty()) {
                job.status = "DONE";
                job.report = "## Nothing found\n\nYour documents don't seem to cover **" + job.goal
                        + "** yet. Upload notes on this topic and run the research agent again.";
                job.step("done", "No relevant pages found in your documents.");
                return;
            }

            job.step("write", "Writing the cited report from " + sources.size() + " pages…");
            StringBuilder prompt = new StringBuilder("Goal: ").append(job.goal).append("\n\nSources:\n");
            for (Source s : sources) {
                prompt.append('[').append(s.n()).append("] ").append(s.title())
                        .append(s.page() != null ? " (page " + s.page() + ")" : "").append('\n').append(s.passage()).append("\n\n");
            }
            String report = llm.generateLong(WRITE, prompt.toString(), 0.3).text().strip();
            report = stripFences(report);
            CheckedReport checked = checkCitations(report, sources.size());
            job.sources = List.copyOf(sources);
            job.cited = checked.cited();
            job.report = checked.text();
            job.status = "DONE";
            job.step("done", "Report ready · cites " + checked.cited().size() + " of " + sources.size() + " pages"
                    + (checked.removed() > 0 ? " · removed " + checked.removed() + " invalid citation(s)" : ""));
        } catch (AiException e) {
            fail(job, e.getMessage());
        } catch (RuntimeException e) {
            log.warn("Research job {} failed", job.id, e);
            fail(job, "The research agent hit an error: " + e.getMessage());
        }
    }

    /** One retry: a single malformed AI reply should not end the whole research job. */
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

    private void gather(Job job, String query, List<Source> sources, Set<String> seen, Set<String> ran) {
        String q = clean(query, 80);
        if (q.isEmpty() || !ran.add(q.toLowerCase(Locale.ROOT)) || sources.size() >= MAX_SOURCES) return;
        SearchResponse res;
        try {
            res = search.searchQuietly(new SearchRequest(q, "SEMANTIC", PER_QUERY_DOCS));
        } catch (RuntimeException e) {
            job.step("search", "Searched \"" + q + "\" — failed: " + e.getMessage());
            return;
        }
        List<String> stems = new ArrayList<>(textProcessor.queryTerms(q));
        if (res.meaningTerms() != null) {
            for (String t : res.meaningTerms()) stems.addAll(textProcessor.queryTerms(t));
        }
        int added = 0;
        Set<String> titles = new LinkedHashSet<>();
        for (SearchResultDto r : res.results()) {
            if (sources.size() >= MAX_SOURCES) break;
            String text = contents.findById(r.documentId()).map(DocumentContent::getContent).orElse("");
            for (EvidenceRetriever.Evidence e : evidence.find(r.documentId(), text, q, stems, 1)) {
                if (e.score() <= 0) continue;
                String key = r.documentId() + ":" + e.page() + ":" + e.text().hashCode();
                if (!seen.add(key)) continue;
                sources.add(new Source(sources.size() + 1, r.documentId(), r.title(), null, e.page(), clean(e.text(), 900)));
                titles.add(r.title() + (e.page() != null ? " p." + e.page() : ""));
                added++;
            }
        }
        job.step("search", "Searched \"" + q + "\"" + (res.meaningTerms() != null && !res.meaningTerms().isEmpty()
                ? " (also: " + String.join(", ", res.meaningTerms().subList(0, Math.min(4, res.meaningTerms().size()))) + ")" : "")
                + " → " + (added == 0 ? "nothing new" : added + " page(s): " + String.join(", ", titles)));
    }

    record CheckedReport(String text, List<Integer> cited, int removed) {
    }

    /** Drops citations to sources that do not exist; returns which real sources the report cites. */
    static CheckedReport checkCitations(String report, int sourceCount) {
        Matcher m = CITE.matcher(report);
        StringBuilder out = new StringBuilder();
        Set<Integer> cited = new java.util.TreeSet<>();
        int removed = 0;
        while (m.find()) {
            int n = Integer.parseInt(m.group(1));
            if (n >= 1 && n <= sourceCount) {
                cited.add(n);
                m.appendReplacement(out, Matcher.quoteReplacement(m.group()));
            } else {
                removed++;
                m.appendReplacement(out, "");
            }
        }
        m.appendTail(out);
        return new CheckedReport(out.toString(), new ArrayList<>(cited), removed);
    }

    private static String stripFences(String s) {
        if (s.startsWith("```")) {
            int nl = s.indexOf('\n');
            s = nl > 0 ? s.substring(nl + 1) : s;
            if (s.endsWith("```")) s = s.substring(0, s.length() - 3);
        }
        return s.strip();
    }

    private static List<String> strings(JsonNode arr, int max) {
        List<String> out = new ArrayList<>();
        for (JsonNode n : arr) {
            String s = clean(n.asText(""), 120);
            if (!s.isEmpty() && !out.contains(s)) out.add(s);
            if (out.size() >= max) break;
        }
        return out;
    }

    private static String clean(String s, int max) {
        String t = s == null ? "" : s.replaceAll("\\s+", " ").strip();
        return t.length() > max ? t.substring(0, max).strip() + "…" : t;
    }
}
