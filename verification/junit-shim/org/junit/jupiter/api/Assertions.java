package org.junit.jupiter.api;

import java.util.Objects;

/** Minimal stand-in for JUnit 5 Assertions (local verification only — real JUnit is used in the project). */
public final class Assertions {
    private Assertions() {}

    private static void fail(String msg) { throw new AssertionError(msg); }

    public static void assertEquals(Object expected, Object actual) { assertEquals(expected, actual, (String) null); }
    public static void assertEquals(Object expected, Object actual, String message) {
        if (!Objects.equals(expected, actual)) fail((message == null ? "" : message + " ==> ") + "expected: <" + expected + "> but was: <" + actual + ">");
    }
    public static void assertEquals(int expected, int actual) { assertEquals((Object) expected, (Object) actual); }
    public static void assertEquals(long expected, long actual) { assertEquals((Object) expected, (Object) actual); }
    public static void assertEquals(double expected, double actual, double delta) {
        if (Math.abs(expected - actual) > delta) fail("expected: <" + expected + "> but was: <" + actual + "> (delta " + delta + ")");
    }
    public static void assertTrue(boolean condition) { assertTrue(condition, "expected true"); }
    public static void assertTrue(boolean condition, String message) { if (!condition) fail(message); }
    public static void assertFalse(boolean condition) { if (condition) fail("expected false"); }
    public static void assertFalse(boolean condition, String message) { if (condition) fail(message); }
    public static void assertNotNull(Object o) { if (o == null) fail("expected not null"); }

    @FunctionalInterface
    public interface Executable { void execute() throws Throwable; }

    public static <T extends Throwable> T assertThrows(Class<T> type, Executable executable) {
        try {
            executable.execute();
        } catch (Throwable t) {
            if (type.isInstance(t)) return type.cast(t);
            fail("expected " + type.getName() + " but got " + t);
        }
        fail("expected " + type.getName() + " to be thrown");
        return null;
    }
}
