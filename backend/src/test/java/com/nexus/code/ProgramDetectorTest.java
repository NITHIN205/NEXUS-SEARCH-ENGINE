package com.nexus.code;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class ProgramDetectorTest {

    private static final String NOTES = """
            Unit 3 – Multithreading
            A thread can be stopped politely by calling interrupt(). Example:
            class Worker extends Thread {
                public void run() {
                    while (!isInterrupted()) { }
                    System.out.println(“Worker stopped”);
                }
            }
            12
            public class StopDemo {
                public static void main(String[] args) throws Exception {
                    Worker w = new Worker();
                    w.start();
                    Thread.sleep(50);
                    w.interrupt();
                    w.join();
                    System.out.println(‘A’ + "" + "done");
                }
            }
            Output: Worker stopped
            Another unrelated example:
            class Counter { int c; void inc() { c++; } }
            class CountDemo {
              public static void main(String[] a) { Counter k = new Counter(); k.inc(); k.inc(); System.out.println("count = " + k.c); }
            }
            """;

    @Test
    void findsEveryProgramWithItsHelpersAndFixesQuotes() {
        List<ProgramDetector.Program> found = ProgramDetector.detect(NOTES);
        assertThat(found).extracting(ProgramDetector.Program::className).containsExactly("StopDemo", "CountDemo");
        String stop = found.get(0).code();
        assertThat(stop).contains("class Worker extends Thread").contains("\"Worker stopped\"").contains("'A'");
        assertThat(stop).doesNotContain("Counter");
        assertThat(found.get(1).code()).contains("class Counter").startsWith("class Counter").contains("public class CountDemo");
    }

    @Test
    void detectedProgramsActuallyRun() {
        SandboxRunner runner = new SandboxRunner();
        List<ProgramDetector.Program> found = ProgramDetector.detect(NOTES);
        SandboxRunner.Result stop = runner.compileAndRun(found.get(0).code(), "");
        assertThat(stop.errors()).isEmpty();
        assertThat(stop.stdout()).isEqualTo("Worker stopped\nAdone\n");
        SandboxRunner.Result count = runner.compileAndRun(found.get(1).code(), "");
        assertThat(count.stdout()).isEqualTo("count = 2\n");
    }

    @Test
    void ignoresTextWithoutPrograms() {
        assertThat(ProgramDetector.detect("The class of 2024 met in the main hall { not code }")).isEmpty();
    }
}
