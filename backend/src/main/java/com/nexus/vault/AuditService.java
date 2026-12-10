package com.nexus.vault;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Audit trail for the private vault: sign-ins, uploads, views, downloads, deletions, searches and
 * questions in private workspaces, and membership changes. Written in the background.
 */
@Service
public class AuditService {

    private static final Logger log = LoggerFactory.getLogger(AuditService.class);
    private final JdbcTemplate jdbc;
    private final ExecutorService writer = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "vault-audit");
        t.setDaemon(true);
        return t;
    });

    public AuditService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** Records an action in the current scope; public-library activity by anonymous users is not audited. */
    public void record(String action, Long documentId, String detail) {
        Scope s = Scope.current();
        if (!s.isPrivateWorkspace() && !s.signedIn()) {
            return;
        }
        record(s.userId(), s.email(), s.workspaceId(), action, documentId, detail, VaultFilter.currentIp());
    }

    void record(Long userId, String email, Long workspaceId, String action, Long documentId, String detail, String ip) {
        String d = detail == null ? null : (detail.length() > 480 ? detail.substring(0, 480) + "…" : detail);
        writer.execute(() -> {
            try {
                jdbc.update("INSERT INTO vault_audit (user_id, user_email, workspace_id, action, document_id, detail, ip) VALUES (?,?,?,?,?,?,?)",
                        userId, email, workspaceId, action, documentId, d, ip);
            } catch (RuntimeException e) {
                log.warn("Could not write audit entry {}: {}", action, e.getMessage());
            }
        });
    }
}
