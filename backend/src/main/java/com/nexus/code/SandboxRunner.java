package com.nexus.code;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import javax.tools.Diagnostic;
import javax.tools.DiagnosticCollector;
import javax.tools.JavaCompiler;
import javax.tools.JavaFileObject;
import javax.tools.SimpleJavaFileObject;
import javax.tools.StandardJavaFileManager;
import javax.tools.ToolProvider;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.StringWriter;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

/**
 * Compiles a Java program in memory and runs it in a separate, locked-down JVM:
 * a security policy that grants nothing (no files, network, environment, reflection, processes),
 * an empty environment, a throwaway working folder, 40 MB of heap, a 6-second limit and capped output.
 * One program runs at a time.
 */
@Component
public class SandboxRunner {

    private static final Logger log = LoggerFactory.getLogger(SandboxRunner.class);
    public static final int TIMEOUT_MS = 6000;
    private static final int OUTPUT_CAP = 32 * 1024;
    private static final int MAX_CODE = 40_000;
    private static final Pattern PUBLIC_TYPE = Pattern.compile("public\\s+(?:final\\s+|abstract\\s+)*(?:class|interface|enum|record)\\s+([A-Za-z_$][\\w$]*)");
    private static final Pattern MAIN = Pattern.compile("static\\s+(?:final\\s+)?void\\s+main\\s*\\(");
    private static final Pattern TYPE = Pattern.compile("(?<![\\w.])(?:class|record|enum|interface)\\s+([A-Za-z_$][\\w$]*)");
    private static final String POLICY = """
            grant {
              permission java.lang.RuntimePermission "exitVM.*";
              permission java.util.PropertyPermission "line.separator", "read";
              permission java.util.PropertyPermission "java.version", "read";
            };
            """;

    public record CompileError(Integer line, String message) {
    }

    public record Result(boolean compiled, List<CompileError> errors, String stdout, String stderr, Integer exitCode,
                         boolean timedOut, boolean truncated, long durationMs, String mainClass) {
    }

    private final Semaphore slot = new Semaphore(1, true);

    public boolean available() {
        return ToolProvider.getSystemJavaCompiler() != null;
    }

    public Result compileAndRun(String code, String stdin) {
        if (code == null || code.isBlank()) throw new IllegalArgumentException("No code to run.");
        if (code.length() > MAX_CODE) throw new IllegalArgumentException("The program is too long (max 40,000 characters).");
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        if (compiler == null) throw new IllegalStateException("The code runner needs a JDK on the server.");
        boolean got;
        try {
            got = slot.tryAcquire(15, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Interrupted.");
        }
        if (!got) throw new IllegalStateException("The code runner is busy. Try again in a few seconds.");
        Path dir = null;
        try {
            dir = Files.createTempDirectory("nexus-run-");
            String main = mainClass(code);
            if (main == null) {
                return new Result(false, List.of(new CompileError(null, "No main method found: the program needs public static void main(String[] args).")),
                        "", "", null, false, false, 0, null);
            }
            String fileName = publicTypeName(code);
            if (fileName == null) fileName = main;
            DiagnosticCollector<JavaFileObject> diagnostics = new DiagnosticCollector<>();
            Path classes = Files.createDirectories(dir.resolve("classes"));
            try (StandardJavaFileManager fm = compiler.getStandardFileManager(diagnostics, Locale.ENGLISH, StandardCharsets.UTF_8)) {
                JavaFileObject source = new SimpleJavaFileObject(URI.create("string:///" + fileName + ".java"), JavaFileObject.Kind.SOURCE) {
                    @Override
                    public CharSequence getCharContent(boolean ignoreEncodingErrors) {
                        return code;
                    }
                };
                List<String> options = List.of("-d", classes.toString(), "-classpath", classes.toString(), "-proc:none",
                        "-nowarn", "-Xlint:none", "-encoding", "UTF-8", "-implicit:none");
                StringWriter out = new StringWriter();
                boolean ok = compiler.getTask(out, fm, diagnostics, options, null, List.of(source)).call();
                if (!ok) {
                    List<CompileError> errors = new ArrayList<>();
                    for (Diagnostic<? extends JavaFileObject> d : diagnostics.getDiagnostics()) {
                        if (d.getKind() != Diagnostic.Kind.ERROR) continue;
                        errors.add(new CompileError(d.getLineNumber() > 0 ? (int) d.getLineNumber() : null,
                                d.getMessage(Locale.ENGLISH)));
                        if (errors.size() >= 12) break;
                    }
                    return new Result(false, errors, "", "", null, false, false, 0, main);
                }
            }
            Path policy = dir.resolve("sandbox.policy");
            Files.writeString(policy, POLICY);
            Path work = Files.createDirectories(dir.resolve("work"));
            return run(classes, policy, work, main, stdin == null ? "" : stdin);
        } catch (IOException e) {
            throw new IllegalStateException("Could not prepare the sandbox: " + e.getMessage(), e);
        } finally {
            slot.release();
            if (dir != null) deleteQuietly(dir);
        }
    }

    private Result run(Path classes, Path policy, Path work, String main, String stdin) throws IOException {
        String javaBin = Path.of(System.getProperty("java.home"), "bin", "java").toString();
        List<String> cmd = List.of(javaBin,
                "-Djava.security.manager=default", "-Djava.security.policy==" + policy,
                "-Xmx40m", "-Xss512k", "-XX:+UseSerialGC", "-XX:TieredStopAtLevel=1", "-XX:CICompilerCount=1",
                "-XX:MaxMetaspaceSize=48m", "-XX:ReservedCodeCacheSize=16m", "-XX:ActiveProcessorCount=1",
                "-Xshare:auto", "-Dfile.encoding=UTF-8", "-Djava.io.tmpdir=" + work, "-Duser.home=" + work,
                "-cp", classes.toString(), main);
        ProcessBuilder pb = new ProcessBuilder(cmd).directory(work.toFile());
        pb.environment().clear();
        pb.environment().put("MALLOC_ARENA_MAX", "1");
        pb.environment().put("LANG", "C.UTF-8");
        long start = System.nanoTime();
        Process p = pb.start();
        Capture out = new Capture(p.getInputStream());
        Capture err = new Capture(p.getErrorStream());
        out.start();
        err.start();
        try (OutputStream in = p.getOutputStream()) {
            in.write(stdin.getBytes(StandardCharsets.UTF_8));
        } catch (IOException ignored) {
            // program exited without reading input
        }
        boolean finished;
        try {
            finished = p.waitFor(TIMEOUT_MS, TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            finished = false;
        }
        if (!finished) {
            p.descendants().forEach(ProcessHandle::destroyForcibly);
            p.destroyForcibly();
            try {
                p.waitFor(2, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
        long ms = (System.nanoTime() - start) / 1_000_000;
        try {
            out.join(1000);
            err.join(1000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        String stderr = cleanStderr(err.text());
        return new Result(true, List.of(), out.text(), stderr, finished ? p.exitValue() : null, !finished,
                out.truncated || err.truncated, ms, main);
    }

    /** Removes the JVM's SecurityManager deprecation notices and makes sandbox refusals readable. */
    static String cleanStderr(String s) {
        StringBuilder b = new StringBuilder();
        for (String line : s.split("\n", -1)) {
            if (line.startsWith("WARNING: A command line option has enabled the Security Manager")
                    || line.startsWith("WARNING: The Security Manager is deprecated")
                    || line.startsWith("WARNING: System::setSecurityManager")) continue;
            b.append(line).append('\n');
        }
        String out = b.toString().strip();
        if (out.contains("java.security.AccessControlException")) {
            out = "Blocked by the NEXUS sandbox (programs here cannot use files, the network, the environment or other programs).\n\n" + out;
        }
        return out;
    }

    /** The top-level type whose body holds {@code main}. */
    static String mainClass(String code) {
        Matcher mm = MAIN.matcher(code);
        if (!mm.find()) return null;
        int mainAt = mm.start();
        Matcher t = TYPE.matcher(code);
        String owner = null;
        int from = 0;
        while (t.find(from) && t.start() < mainAt) {
            int open = code.indexOf('{', t.end());
            if (open >= 0 && open < mainAt) {
                int close = ProgramDetector.matchBrace(code, open);
                if (close < 0 || close > mainAt) {
                    owner = t.group(1);
                    // continue scanning only after this block's header: nested types inside would also contain main
                    if (close < 0) break;
                    return owner == null ? null : topLevelOwner(code, t.start(), owner);
                }
            }
            from = t.end();
        }
        return owner;
    }

    /** If the matched type is nested inside another one, the outer type is what `java` must launch. */
    private static String topLevelOwner(String code, int declAt, String name) {
        Matcher t = TYPE.matcher(code);
        int from = 0;
        while (t.find(from) && t.start() < declAt) {
            int open = code.indexOf('{', t.end());
            if (open >= 0 && open < declAt) {
                int close = ProgramDetector.matchBrace(code, open);
                if (close > declAt) return t.group(1);
            }
            from = t.end();
        }
        return name;
    }

    private static String publicTypeName(String code) {
        Matcher m = PUBLIC_TYPE.matcher(code);
        return m.find() ? m.group(1) : null;
    }

    private static void deleteQuietly(Path dir) {
        try (Stream<Path> walk = Files.walk(dir)) {
            walk.sorted(Comparator.reverseOrder()).forEach(f -> {
                try {
                    Files.deleteIfExists(f);
                } catch (IOException ignored) {
                    // best effort
                }
            });
        } catch (IOException e) {
            log.debug("Could not clean {}", dir);
        }
    }

    private static final class Capture extends Thread {
        private final InputStream in;
        private final ByteArrayOutputStream buf = new ByteArrayOutputStream();
        volatile boolean truncated;

        Capture(InputStream in) {
            this.in = in;
            setDaemon(true);
        }

        @Override
        public void run() {
            byte[] chunk = new byte[4096];
            try {
                int n;
                while ((n = in.read(chunk)) > 0) {
                    synchronized (buf) {
                        int room = OUTPUT_CAP - buf.size();
                        if (room > 0) buf.write(chunk, 0, Math.min(room, n));
                        if (n > room) truncated = true;
                    }
                }
            } catch (IOException ignored) {
                // process ended
            }
        }

        String text() {
            synchronized (buf) {
                return buf.toString(StandardCharsets.UTF_8);
            }
        }
    }
}
