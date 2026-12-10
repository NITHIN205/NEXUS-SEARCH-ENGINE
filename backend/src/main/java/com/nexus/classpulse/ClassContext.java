package com.nexus.classpulse;

/** The class code a request carries (X-Nexus-Class), if the user joined a class. */
public final class ClassContext {
    private static final ThreadLocal<String> CODE = new ThreadLocal<>();

    private ClassContext() {
    }

    public static String code() {
        return CODE.get();
    }

    public static void set(String code) {
        if (code == null || code.isBlank()) CODE.remove(); else CODE.set(code.strip());
    }

    public static void clear() {
        CODE.remove();
    }
}
