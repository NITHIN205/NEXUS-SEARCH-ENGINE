package com.nexus.vault;

import com.nexus.entity.Document;

import java.util.Objects;

/**
 * Who is calling and which library they are working in. {@code workspaceId == null} is the public
 * library (everything NEXUS did before the vault); otherwise a private workspace the user belongs to.
 */
public record Scope(Long userId, String email, String name, Long workspaceId, String role, boolean privateMode) {

    public static final Scope PUBLIC = new Scope(null, null, null, null, null, false);

    public boolean isPrivateWorkspace() {
        return workspaceId != null;
    }

    public boolean signedIn() {
        return userId != null;
    }

    /** True when the document belongs to the library this request is working in. */
    public boolean matches(Document d) {
        return d != null && Objects.equals(d.getWorkspaceId(), workspaceId);
    }

    /** Workspace id for SQL ({@code COALESCE(workspace_id, 0) = ?}); 0 is the public library. */
    public long sqlWorkspace() {
        return workspaceId == null ? 0L : workspaceId;
    }

    public boolean canWrite() {
        return workspaceId == null || "OWNER".equals(role) || "EDITOR".equals(role);
    }

    // ------------------------------------------------------------ per-request holder

    private static final ThreadLocal<Scope> CURRENT = new ThreadLocal<>();

    public static Scope current() {
        Scope s = CURRENT.get();
        return s == null ? PUBLIC : s;
    }

    static void set(Scope scope) {
        CURRENT.set(scope);
    }

    static void clear() {
        CURRENT.remove();
    }

    /** Runs work on another thread with this scope (e.g. background tasks started by a request). */
    public Runnable wrap(Runnable r) {
        Scope captured = this;
        return () -> {
            Scope previous = CURRENT.get();
            CURRENT.set(captured);
            try {
                r.run();
            } finally {
                if (previous == null) CURRENT.remove(); else CURRENT.set(previous);
            }
        };
    }
}
