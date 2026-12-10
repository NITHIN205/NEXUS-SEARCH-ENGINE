package com.nexus.code;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class SandboxRunnerTest {

    private final SandboxRunner runner = new SandboxRunner();

    private SandboxRunner.Result run(String code) {
        return runner.compileAndRun(code, "");
    }

    @Test
    void runsAProgramAndReadsInput() {
        SandboxRunner.Result r = runner.compileAndRun("""
                import java.util.Scanner;
                public class Hello {
                    public static void main(String[] args) {
                        Scanner sc = new Scanner(System.in);
                        int n = sc.nextInt();
                        for (int i = 1; i <= n; i++) System.out.println("Line " + i);
                    }
                }
                """, "3\n");
        assertThat(r.compiled()).isTrue();
        assertThat(r.exitCode()).isZero();
        assertThat(r.stdout()).isEqualTo("Line 1\nLine 2\nLine 3\n");
        assertThat(r.stderr()).doesNotContain("Security Manager");
    }

    @Test
    void threadsAndInterruptWork() {
        SandboxRunner.Result r = run("""
                public class Stop {
                    public static void main(String[] args) throws Exception {
                        Thread t = new Thread(() -> {
                            try { Thread.sleep(10_000); } catch (InterruptedException e) { System.out.println("interrupted"); }
                        });
                        t.start(); t.interrupt(); t.join();
                        System.exit(0);
                    }
                }
                """);
        assertThat(r.stdout()).contains("interrupted");
        assertThat(r.exitCode()).isZero();
    }

    @Test
    void blocksFilesNetworkEnvironmentAndProcesses() {
        assertBlocked("new java.io.FileReader(\"/etc/passwd\").read();");
        assertBlocked("java.nio.file.Files.writeString(java.nio.file.Path.of(\"x.txt\"), \"hi\");");
        assertBlocked("new java.net.Socket(\"example.com\", 80);");
        assertBlocked("System.out.println(System.getenv(\"PATH\"));");
        assertBlocked("Runtime.getRuntime().exec(\"ls\");");
        assertBlocked("System.out.println(System.getProperty(\"user.dir\"));");
        assertBlocked("var f = String.class.getDeclaredField(\"value\"); f.setAccessible(true);");
    }

    private void assertBlocked(String body) {
        SandboxRunner.Result r = run("public class T { public static void main(String[] a) throws Exception { " + body + " System.out.println(\"ESCAPED\"); } }");
        assertThat(r.compiled()).as(body).isTrue();
        assertThat(r.stdout()).as(body).doesNotContain("ESCAPED");
        assertThat(r.stderr()).as(body).contains("Blocked by the NEXUS sandbox");
    }

    @Test
    void stopsInfiniteLoopsAndCapsOutput() {
        SandboxRunner.Result loop = run("public class L { public static void main(String[] a) { while (true) {} } }");
        assertThat(loop.timedOut()).isTrue();
        SandboxRunner.Result spam = run("public class S { public static void main(String[] a) { while (true) System.out.println(\"spam spam spam\"); } }");
        assertThat(spam.truncated()).isTrue();
        assertThat(spam.stdout().length()).isLessThanOrEqualTo(32 * 1024);
    }

    @Test
    void memoryBombIsContained() {
        SandboxRunner.Result r = run("public class M { public static void main(String[] a) { java.util.List<long[]> l = new java.util.ArrayList<>(); while (true) l.add(new long[1_000_000]); } }");
        assertThat(r.stderr()).contains("OutOfMemoryError");
    }

    @Test
    void reportsCompileErrorsWithLines() {
        SandboxRunner.Result r = run("public class E {\n public static void main(String[] a) {\n int x = \"no\";\n }\n}\n");
        assertThat(r.compiled()).isFalse();
        assertThat(r.errors()).isNotEmpty();
        assertThat(r.errors().get(0).line()).isEqualTo(3);
    }

    @Test
    void findsMainClassAmongHelpers() {
        assertThat(SandboxRunner.mainClass("class A { void f(){} }\npublic class Demo { static class In {} public static void main(String[] x){} }")).isEqualTo("Demo");
        assertThat(SandboxRunner.mainClass("class Outer { static class Inner { public static void main(String[] a){} } }")).isEqualTo("Outer");
    }
}
