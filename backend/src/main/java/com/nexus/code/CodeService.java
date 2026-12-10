package com.nexus.code;

import com.fasterxml.jackson.databind.JsonNode;
import com.nexus.ai.AiException;
import com.nexus.ai.LlmService;
import com.nexus.entity.Document;
import com.nexus.entity.DocumentContent;
import com.nexus.entity.DocumentStatus;
import com.nexus.exception.InvalidRequestException;
import com.nexus.repository.DocumentContentRepository;
import com.nexus.repository.DocumentRepository;
import com.nexus.vault.AuditService;
import com.nexus.vault.Scope;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** "Run the code in your notes": finds Java programs in documents, runs them in the sandbox and explains the output. */
@Service
public class CodeService {

    private static final Logger log = LoggerFactory.getLogger(CodeService.class);
    private static final int MAX_LISTED = 200;
    private static final int RUNS_PER_WINDOW = 25;
    private static final long WINDOW_MS = 10 * 60_000L;

    public record ProgramInfo(String id, long documentId, String title, String filename, Integer page,
                              String className, String code, int lines) {
    }

    public record ProgramsResponse(List<ProgramInfo> programs, int documentsScanned, boolean runnerAvailable) {
    }

    public record RunRequest(String code, String stdin, Boolean explain) {
    }

    public record OutputLine(int line, String text, String explanation) {
    }

    public record Explanation(String summary, List<OutputLine> lines, String error) {
    }

    public record RunResponse(boolean compiled, List<SandboxRunner.CompileError> errors, String stdout, String stderr,
                              Integer exitCode, boolean timedOut, boolean truncated, long durationMs, String mainClass,
                              boolean repaired, String code, List<String> changes, Explanation explanation,
                              String model, String note) {
    }

    private record Cached(int tokens, List<ProgramInfo> programs) {
    }

    private final DocumentRepository documents;
    private final DocumentContentRepository contents;
    private final JdbcTemplate jdbc;
    private final SandboxRunner runner;
    private final LlmService llm;
    private final AuditService audit;
    private final Map<Long, Cached> cache = Collections.synchronizedMap(new HashMap<>());
    private final Map<String, Deque<Long>> runsByIp = Collections.synchronizedMap(new LinkedHashMap<>(64, 0.75f, true) {
        @Override
        protected boolean removeEldestEntry(Map.Entry<String, Deque<Long>> eldest) {
            return size() > 2000;
        }
    });

    public CodeService(DocumentRepository documents, DocumentContentRepository contents, JdbcTemplate jdbc,
                       SandboxRunner runner, LlmService llm, AuditService audit) {
        this.documents = documents;
        this.contents = contents;
        this.jdbc = jdbc;
        this.runner = runner;
        this.llm = llm;
        this.audit = audit;
    }

    // ------------------------------------------------------------------ finding programs

    public ProgramsResponse programs() {
        Scope scope = Scope.current();
        List<Document> docs = documents.findByStatus(DocumentStatus.INDEXED).stream().filter(scope::matches).toList();
        List<ProgramInfo> out = new ArrayList<>();
        for (Document d : docs) {
            Cached c = cache.get(d.getId());
            if (c == null || c.tokens() != d.getTokenCount()) {
                c = new Cached(d.getTokenCount(), scan(d));
                cache.put(d.getId(), c);
            }
            out.addAll(c.programs());
            if (out.size() >= MAX_LISTED) break;
        }
        return new ProgramsResponse(out.size() > MAX_LISTED ? out.subList(0, MAX_LISTED) : out, docs.size(), runner.available());
    }

    private List<ProgramInfo> scan(Document d) {
        String text = contents.findById(d.getId()).map(DocumentContent::getContent).orElse("");
        if (!text.contains("main")) return List.of();
        List<ProgramDetector.Program> found;
        try {
            found = ProgramDetector.detect(text);
        } catch (RuntimeException e) {
            log.warn("Program detection failed for document {}", d.getId(), e);
            return List.of();
        }
        if (found.isEmpty()) return List.of();
        List<Object[]> pages = jdbc.query("SELECT page_number, content FROM document_pages WHERE document_id = ? ORDER BY page_number",
                (rs, i) -> new Object[]{rs.getInt(1), rs.getString(2)}, d.getId());
        List<ProgramInfo> out = new ArrayList<>();
        int i = 0;
        for (ProgramDetector.Program p : found) {
            out.add(new ProgramInfo(d.getId() + "-" + (i++), d.getId(), d.getTitle(), d.getOriginalFilename(),
                    pageOf(p, pages), p.className(), p.code(), (int) p.code().lines().count()));
        }
        return out;
    }

    private static Integer pageOf(ProgramDetector.Program p, List<Object[]> pages) {
        String needle = squash("class " + p.className());
        String mainNeedle = squash("void main");
        Integer fallback = null;
        for (Object[] page : pages) {
            String content = squash(ProgramDetector.clean((String) page[1]));
            int at = content.indexOf(needle);
            if (at < 0) continue;
            if (fallback == null) fallback = (Integer) page[0];
            if (content.indexOf(mainNeedle, at) >= 0) return (Integer) page[0];
        }
        return fallback;
    }

    private static String squash(String s) {
        return s.replaceAll("\\s+", " ");
    }

    // ------------------------------------------------------------------ running

    public RunResponse run(RunRequest r, String clientIp) {
        if (r == null || r.code() == null || r.code().isBlank()) throw new InvalidRequestException("There is no code to run.");
        if (r.code().length() > 40_000) throw new InvalidRequestException("The program is too long (max 40,000 characters).");
        if (r.stdin() != null && r.stdin().length() > 10_000) throw new InvalidRequestException("Input is too long (max 10,000 characters).");
        if (!runner.available()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "RUNNER_UNAVAILABLE", "The code runner is not available on this server yet.");
        }
        rateLimit(clientIp);
        boolean ai = !Scope.current().privateMode() && llm.isConfigured();
        String code = ProgramDetector.clean(r.code());
        audit.record("RUN_CODE", null, SandboxRunner.mainClass(code));

        SandboxRunner.Result res = execute(code, r.stdin());
        boolean repaired = false;
        List<String> changes = List.of();
        String note = null;
        if (!res.compiled() && ai) {
            Repair fix = repair(code, res.errors());
            if (fix != null) {
                SandboxRunner.Result second = execute(fix.code(), r.stdin());
                if (second.compiled()) {
                    res = second;
                    code = fix.code();
                    repaired = true;
                    changes = fix.changes();
                }
            }
        } else if (!res.compiled()) {
            note = Scope.current().privateMode() ? "Private mode: AI repair of PDF-extraction damage is off." : null;
        }

        Explanation explanation = null;
        if (res.compiled() && !Boolean.FALSE.equals(r.explain())) {
            if (ai) {
                explanation = explain(code, r.stdin(), res);
            } else {
                note = Scope.current().privateMode() ? "Private mode: the program ran on NEXUS; the AI explanation is off." : "AI explanations are not configured.";
            }
        }
        return new RunResponse(res.compiled(), res.errors(), res.stdout(), res.stderr(), res.exitCode(), res.timedOut(),
                res.truncated(), res.durationMs(), res.mainClass(), repaired, code, changes, explanation,
                ai ? llm.model() : null, note);
    }

    private SandboxRunner.Result execute(String code, String stdin) {
        try {
            return runner.compileAndRun(code, stdin);
        } catch (IllegalArgumentException e) {
            throw new InvalidRequestException(e.getMessage());
        } catch (IllegalStateException e) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "RUNNER_BUSY", e.getMessage());
        }
    }

    private void rateLimit(String ip) {
        String key = ip == null ? "?" : ip;
        long now = System.currentTimeMillis();
        Deque<Long> q = runsByIp.computeIfAbsent(key, k -> new ArrayDeque<>());
        synchronized (q) {
            while (!q.isEmpty() && now - q.peekFirst() > WINDOW_MS) q.pollFirst();
            if (q.size() >= RUNS_PER_WINDOW) {
                throw new AiException(HttpStatus.TOO_MANY_REQUESTS, "RATE_LIMITED", "Too many runs. Wait a few minutes and try again.");
            }
            q.addLast(now);
        }
    }

    // ------------------------------------------------------------------ AI help

    private record Repair(String code, List<String> changes) {
    }

    private static final String REPAIR = """
            This Java program was copied out of a PDF of lecture notes, so extraction may have damaged it: lost line
            breaks (a // comment swallowing code), page numbers or headers in the middle, broken quotes, missing
            imports, split identifiers. Fix ONLY that kind of damage so it compiles. Do not change what the program
            does, do not add features, keep the class names. Return JSON:
            {"code":"the full fixed program","changes":["short description of each fix"]}
            """;

    private Repair repair(String code, List<SandboxRunner.CompileError> errors) {
        try {
            StringBuilder p = new StringBuilder("Compiler errors:\n");
            for (SandboxRunner.CompileError e : errors) {
                p.append("- line ").append(e.line() == null ? "?" : e.line()).append(": ").append(firstLine(e.message())).append('\n');
            }
            p.append("\nProgram:\n").append(numbered(code));
            JsonNode json = llm.generateJson(REPAIR, p.toString(), 0.0);
            String fixed = json.path("code").asText("").strip();
            if (fixed.isEmpty()) return null;
            double ratio = (double) fixed.length() / Math.max(1, code.length());
            if (ratio < 0.5 || ratio > 1.8) return null; // that would be a different program, not a repair
            List<String> changes = new ArrayList<>();
            for (JsonNode c : json.path("changes")) {
                String s = c.asText("").strip();
                if (!s.isEmpty()) changes.add(s.length() > 160 ? s.substring(0, 160) : s);
                if (changes.size() >= 8) break;
            }
            return new Repair(fixed + "\n", changes);
        } catch (RuntimeException e) {
            log.warn("Code repair failed: {}", e.getMessage());
            return null;
        }
    }

    private static final String EXPLAIN = """
            You are a patient programming teacher. A student ran the Java program below. Explain the output LINE BY
            LINE: for each numbered output line, say which statement printed it and why it has exactly that value
            (trace the variables, loop iterations, method calls, thread scheduling). If the program ended with an
            exception or a timeout, explain why in the summary. Plain, simple English. Return JSON:
            {"summary":"2-3 sentences on what the program does and what the output shows",
             "lines":[{"n":1,"explanation":"..."}],
             "error":"explanation of the exception/timeout, or empty"}
            If several output lines come from the same loop you may still explain each one briefly.
            """;

    private Explanation explain(String code, String stdin, SandboxRunner.Result res) {
        List<String> outLines = res.stdout().isEmpty() ? List.of() : List.of(res.stdout().split("\n", -1));
        if (!outLines.isEmpty() && outLines.get(outLines.size() - 1).isEmpty()) outLines = outLines.subList(0, outLines.size() - 1);
        int shown = Math.min(outLines.size(), 40);
        StringBuilder p = new StringBuilder("Program:\n").append(numbered(code));
        if (stdin != null && !stdin.isBlank()) p.append("\nInput given:\n").append(stdin.strip()).append('\n');
        p.append("\nOutput lines:\n");
        for (int i = 0; i < shown; i++) p.append(i + 1).append(": ").append(outLines.get(i)).append('\n');
        if (outLines.isEmpty()) p.append("(no output)\n");
        if (outLines.size() > shown) p.append("(… ").append(outLines.size() - shown).append(" more lines not shown)\n");
        if (!res.stderr().isBlank()) p.append("\nError output:\n").append(res.stderr(), 0, Math.min(1500, res.stderr().length())).append('\n');
        if (res.timedOut()) p.append("\nThe program was stopped after ").append(SandboxRunner.TIMEOUT_MS / 1000).append(" seconds (time limit).\n");
        try {
            JsonNode json = llm.generateJson(EXPLAIN, p.toString(), 0.2);
            Map<Integer, String> byLine = new HashMap<>();
            for (JsonNode l : json.path("lines")) {
                int n = l.path("n").asInt(0);
                String e = l.path("explanation").asText("").strip();
                if (n >= 1 && n <= shown && !e.isEmpty()) byLine.putIfAbsent(n, e);
            }
            List<OutputLine> lines = new ArrayList<>();
            for (int i = 0; i < shown; i++) lines.add(new OutputLine(i + 1, outLines.get(i), byLine.get(i + 1)));
            String err = json.path("error").asText("").strip();
            return new Explanation(json.path("summary").asText("").strip(), lines, err.isEmpty() ? null : err);
        } catch (RuntimeException e) {
            log.warn("Output explanation failed: {}", e.getMessage());
            return null;
        }
    }

    private static String numbered(String code) {
        StringBuilder b = new StringBuilder();
        int n = 1;
        for (String line : code.split("\n", -1)) b.append(n++).append(" | ").append(line).append('\n');
        return b.toString();
    }

    private static String firstLine(String s) {
        int nl = s.indexOf('\n');
        return nl < 0 ? s : s.substring(0, nl);
    }
}
