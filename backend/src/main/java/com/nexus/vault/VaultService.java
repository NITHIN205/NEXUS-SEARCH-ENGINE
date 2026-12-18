package com.nexus.vault;

import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;

/** Accounts, sessions, workspaces and memberships of the Private Knowledge Vault. */
@Service
public class VaultService {

    private static final Duration SESSION_TTL = Duration.ofDays(14);
    private static final Duration TICKET_TTL = Duration.ofMinutes(10);
    private static final List<String> ROLES = List.of("OWNER", "EDITOR", "VIEWER");

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final AuditService audit;
    private final SecureRandom random = new SecureRandom();
    /** Short-lived links that let a new browser tab open one private PDF without sending headers. */
    private final Map<String, Ticket> tickets = new ConcurrentHashMap<>();

    record Ticket(Scope scope, long documentId, Instant expiresAt) {
    }

    /** Account (email) that receives documents uploaded before personal libraries existed (NEXUS_OWNER_EMAIL). */
    private final String ownerEmail;

    public VaultService(JdbcTemplate jdbc, TransactionTemplate tx, AuditService audit,
                        @org.springframework.beans.factory.annotation.Value("${nexus.owner-email:}") String ownerEmail) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.audit = audit;
        this.ownerEmail = normalizeEmail(ownerEmail);
    }

    // ------------------------------------------------------------ personal libraries

    /** The user's own private library ("My documents"), created the first time it is needed. */
    public long personalWorkspace(long userId) {
        List<Long> found = jdbc.queryForList("SELECT id FROM vault_workspaces WHERE owner_id = ? AND personal", Long.class, userId);
        if (!found.isEmpty()) return found.get(0);
        Long id = tx.execute(st -> {
            List<Long> created = jdbc.queryForList("""
                    INSERT INTO vault_workspaces (name, owner_id, personal) VALUES ('My documents', ?, TRUE)
                    ON CONFLICT (owner_id) WHERE personal DO NOTHING RETURNING id""", Long.class, userId);
            if (created.isEmpty()) return null; // created at the same moment by another request
            jdbc.update("INSERT INTO vault_members (workspace_id, user_id, role) VALUES (?, ?, 'OWNER')", created.get(0), userId);
            return created.get(0);
        });
        return id != null ? id
                : jdbc.queryForObject("SELECT id FROM vault_workspaces WHERE owner_id = ? AND personal", Long.class, userId);
    }

    /**
     * Documents uploaded before personal libraries existed have no owner (workspace_id NULL) and are hidden
     * from everyone. When the account named by NEXUS_OWNER_EMAIL signs in, they move into its library.
     */
    private void claimUnownedDocuments(long userId, String email) {
        if (ownerEmail.isEmpty() || !ownerEmail.equals(email)) return;
        long ws = personalWorkspace(userId);
        int moved = jdbc.update("UPDATE documents SET workspace_id = ? WHERE workspace_id IS NULL", ws);
        if (moved > 0) {
            jdbc.update("UPDATE absence_certificates SET workspace_id = ? WHERE workspace_id IS NULL", ws);
            audit.record(userId, email, ws, "DOCUMENTS_CLAIMED", null, moved + " earlier documents moved into My documents", null);
        }
    }

    // ------------------------------------------------------------ accounts and sessions

    public VaultDtos.SessionResponse register(VaultDtos.RegisterRequest r, String ip) {
        String email = normalizeEmail(r.email());
        Integer exists = jdbc.queryForObject("SELECT count(*) FROM vault_users WHERE email = ?", Integer.class, email);
        if (exists != null && exists > 0) {
            throw new VaultException(HttpStatus.CONFLICT, "EMAIL_TAKEN", "An account with this email already exists. Sign in instead.");
        }
        Long id = jdbc.queryForObject("INSERT INTO vault_users (email, name, password_hash) VALUES (?,?,?) RETURNING id",
                Long.class, email, r.name().strip(), PasswordHasher.hash(r.password()));
        audit.record(id, email, null, "ACCOUNT_CREATED", null, null, ip);
        return newSession(id, email, ip, "SIGN_IN");
    }

    public VaultDtos.SessionResponse login(VaultDtos.LoginRequest r, String ip) {
        String email = normalizeEmail(r.email());
        List<Object[]> rows = jdbc.query("SELECT id, password_hash FROM vault_users WHERE email = ?",
                (rs, i) -> new Object[]{rs.getLong(1), rs.getString(2)}, email);
        if (!rows.isEmpty() && NO_PASSWORD.equals(rows.get(0)[1])) {
            List<String> providers = jdbc.queryForList("SELECT provider FROM vault_identities WHERE user_id = ? ORDER BY created_at",
                    String.class, rows.get(0)[0]);
            String with = providers.isEmpty() ? "the button you used before" : label(providers.get(0));
            throw VaultException.unauthorized("This account signs in with " + with + ". Use that button above.");
        }
        if (rows.isEmpty() || !PasswordHasher.verify(r.password(), (String) rows.get(0)[1])) {
            audit.record(rows.isEmpty() ? null : (Long) rows.get(0)[0], email, null, "SIGN_IN_FAILED", null, null, ip);
            throw VaultException.unauthorized("Email or password is incorrect.");
        }
        return newSession((Long) rows.get(0)[0], email, ip, "SIGN_IN");
    }

    /** Marker stored as the password of accounts made with Google, Microsoft or GitHub: it never verifies. */
    static final String NO_PASSWORD = "external-sign-in-only";

    /**
     * Signs in with an outside account (Google, Microsoft, GitHub). A known outside account signs in to its linked
     * NEXUS account. A new one is linked to the NEXUS account with the same email only when the provider has
     * verified that email ({@code emailVerified}); otherwise a new NEXUS account is created.
     */
    VaultDtos.SessionResponse externalSignIn(String provider, String subject, String rawEmail, boolean emailVerified,
                                             String displayName, String ip) {
        String email = normalizeEmail(rawEmail);
        List<Long> linked = jdbc.queryForList("SELECT user_id FROM vault_identities WHERE provider = ? AND subject = ?",
                Long.class, provider, subject);
        if (!linked.isEmpty()) {
            long userId = linked.get(0);
            String accountEmail = user(userId).map(VaultDtos.UserDto::email).orElse(email);
            return newSession(userId, accountEmail, ip, "SIGN_IN");
        }
        if (email.isEmpty() || !email.contains("@")) {
            throw new VaultException(HttpStatus.BAD_REQUEST, "NO_EMAIL",
                    "Your " + label(provider) + " account did not share an email address, so NEXUS cannot make an account for it.");
        }
        List<Long> existing = jdbc.queryForList("SELECT id FROM vault_users WHERE email = ?", Long.class, email);
        if (!existing.isEmpty()) {
            if (!emailVerified) {
                throw new VaultException(HttpStatus.CONFLICT, "EMAIL_TAKEN", "A NEXUS account already uses " + email
                        + ". Sign in with its password first; " + label(provider) + " did not confirm this email.");
            }
            long userId = existing.get(0);
            jdbc.update("INSERT INTO vault_identities (provider, subject, user_id, email) VALUES (?,?,?,?)", provider, subject, userId, email);
            audit.record(userId, email, null, "ACCOUNT_LINKED", null, label(provider), ip);
            return newSession(userId, email, ip, "SIGN_IN");
        }
        String name = displayName == null || displayName.isBlank() ? email.substring(0, email.indexOf('@')) : displayName.strip();
        if (name.length() > 120) name = name.substring(0, 120);
        String finalName = name;
        Long userId = tx.execute(st -> {
            Long id = jdbc.queryForObject("INSERT INTO vault_users (email, name, password_hash) VALUES (?,?,?) RETURNING id",
                    Long.class, email, finalName, NO_PASSWORD);
            jdbc.update("INSERT INTO vault_identities (provider, subject, user_id, email) VALUES (?,?,?,?)", provider, subject, id, email);
            return id;
        });
        audit.record(userId, email, null, "ACCOUNT_CREATED", null, "with " + label(provider), ip);
        return newSession(userId, email, ip, "SIGN_IN");
    }

    static String label(String provider) {
        return switch (provider) {
            case "google" -> "Google";
            case "microsoft" -> "Microsoft";
            case "github" -> "GitHub";
            default -> provider;
        };
    }

    private VaultDtos.SessionResponse newSession(long userId, String email, String ip, String action) {
        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        Instant expires = Instant.now().plus(SESSION_TTL);
        jdbc.update("INSERT INTO vault_sessions (token_hash, user_id, expires_at) VALUES (?,?,?)",
                sha256(token), userId, Timestamp.from(expires));
        jdbc.update("DELETE FROM vault_sessions WHERE expires_at < now()");
        audit.record(userId, email, null, action, null, null, ip);
        personalWorkspace(userId);
        claimUnownedDocuments(userId, email);
        VaultDtos.UserDto user = user(userId).orElseThrow();
        return new VaultDtos.SessionResponse(token, expires, user, workspaces(userId));
    }

    public void logout(String token) {
        if (token != null) {
            Scope s = Scope.current();
            jdbc.update("DELETE FROM vault_sessions WHERE token_hash = ?", sha256(token));
            if (s.signedIn()) audit.record(s.userId(), s.email(), null, "SIGN_OUT", null, null, VaultFilter.currentIp());
        }
    }

    /** The signed-in user for a bearer token, or empty when the token is unknown or expired. */
    Optional<VaultDtos.UserDto> userForToken(String token) {
        if (token == null || token.isBlank()) return Optional.empty();
        List<VaultDtos.UserDto> rows = jdbc.query("""
                SELECT u.id, u.email, u.name FROM vault_sessions s JOIN vault_users u ON u.id = s.user_id
                WHERE s.token_hash = ? AND s.expires_at > now()""",
                (rs, i) -> new VaultDtos.UserDto(rs.getLong(1), rs.getString(2), rs.getString(3)), sha256(token));
        return rows.stream().findFirst();
    }

    Optional<VaultDtos.UserDto> user(long id) {
        return jdbc.query("SELECT id, email, name FROM vault_users WHERE id = ?",
                (rs, i) -> new VaultDtos.UserDto(rs.getLong(1), rs.getString(2), rs.getString(3)), id).stream().findFirst();
    }

    /** The user's role in a workspace, or empty when they are not a member. */
    Optional<String> role(long userId, long workspaceId) {
        return jdbc.queryForList("SELECT role FROM vault_members WHERE user_id = ? AND workspace_id = ?",
                String.class, userId, workspaceId).stream().findFirst();
    }

    public VaultDtos.MeResponse me() {
        Scope s = requireUser();
        return new VaultDtos.MeResponse(user(s.userId()).orElseThrow(() -> VaultException.unauthorized("Please sign in again.")),
                workspaces(s.userId()));
    }

    // ------------------------------------------------------------ workspaces and members

    public List<VaultDtos.WorkspaceDto> workspaces(long userId) {
        return jdbc.query("""
                SELECT w.id, w.name, m.role, w.created_at,
                       (SELECT count(*) FROM documents d WHERE d.workspace_id = w.id) AS docs,
                       (SELECT count(*) FROM vault_members x WHERE x.workspace_id = w.id) AS members,
                       w.personal
                FROM vault_workspaces w JOIN vault_members m ON m.workspace_id = w.id AND m.user_id = ?
                ORDER BY w.personal DESC, w.created_at""",
                (rs, i) -> new VaultDtos.WorkspaceDto(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getLong(5),
                        rs.getInt(6), rs.getTimestamp(4).toInstant(), rs.getBoolean(7)), userId);
    }

    public VaultDtos.WorkspaceDto createWorkspace(String name) {
        Scope s = requireUser();
        Long id = tx.execute(st -> {
            Long w = jdbc.queryForObject("INSERT INTO vault_workspaces (name, owner_id) VALUES (?, ?) RETURNING id",
                    Long.class, name.strip(), s.userId());
            jdbc.update("INSERT INTO vault_members (workspace_id, user_id, role) VALUES (?, ?, 'OWNER')", w, s.userId());
            return w;
        });
        audit.record(s.userId(), s.email(), id, "WORKSPACE_CREATED", null, name.strip(), VaultFilter.currentIp());
        return workspaces(s.userId()).stream().filter(w -> w.id() == id).findFirst().orElseThrow();
    }

    /** Document ids of a workspace (the caller deletes them from the index before the workspace goes). */
    public List<Long> documentIds(long workspaceId) {
        return jdbc.queryForList("SELECT id FROM documents WHERE workspace_id = ?", Long.class, workspaceId);
    }

    public void requireNotPersonal(long workspaceId, String message) {
        boolean personal = jdbc.queryForList("SELECT personal FROM vault_workspaces WHERE id = ?", Boolean.class, workspaceId)
                .stream().findFirst().orElse(false);
        if (personal) {
            throw new VaultException(HttpStatus.BAD_REQUEST, "PERSONAL_LIBRARY", message);
        }
    }

    public void deleteWorkspaceRow(long workspaceId) {
        Scope s = requireRole(workspaceId, "OWNER");
        Integer left = jdbc.queryForObject("SELECT count(*) FROM documents WHERE workspace_id = ?", Integer.class, workspaceId);
        if (left != null && left > 0) {
            throw new VaultException(HttpStatus.CONFLICT, "WORKSPACE_NOT_EMPTY", "Delete the workspace's documents first.");
        }
        jdbc.update("DELETE FROM vault_workspaces WHERE id = ?", workspaceId);
        audit.record(s.userId(), s.email(), workspaceId, "WORKSPACE_DELETED", null, null, VaultFilter.currentIp());
    }

    public List<VaultDtos.MemberDto> members(long workspaceId) {
        requireRole(workspaceId, "OWNER", "EDITOR", "VIEWER");
        return jdbc.query("""
                SELECT u.id, u.email, u.name, m.role, m.added_at FROM vault_members m JOIN vault_users u ON u.id = m.user_id
                WHERE m.workspace_id = ? ORDER BY CASE m.role WHEN 'OWNER' THEN 0 WHEN 'EDITOR' THEN 1 ELSE 2 END, u.email""",
                (rs, i) -> new VaultDtos.MemberDto(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4),
                        rs.getTimestamp(5).toInstant()), workspaceId);
    }

    public List<VaultDtos.MemberDto> addMember(long workspaceId, VaultDtos.AddMemberRequest r) {
        Scope s = requireRole(workspaceId, "OWNER");
        requireNotPersonal(workspaceId, "My documents is only yours. Create a shared workspace to work with others.");
        String role = r.role().toUpperCase(Locale.ROOT);
        if (!ROLES.contains(role) || "OWNER".equals(role)) {
            throw new VaultException(HttpStatus.BAD_REQUEST, "BAD_ROLE", "Role must be EDITOR or VIEWER.");
        }
        String email = normalizeEmail(r.email());
        Long userId = jdbc.queryForList("SELECT id FROM vault_users WHERE email = ?", Long.class, email).stream().findFirst()
                .orElseThrow(() -> new VaultException(HttpStatus.NOT_FOUND, "NO_SUCH_USER",
                        "No NEXUS account uses " + email + ". Ask them to create one first."));
        jdbc.update("""
                INSERT INTO vault_members (workspace_id, user_id, role) VALUES (?, ?, ?)
                ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role
                WHERE vault_members.role <> 'OWNER'""", workspaceId, userId, role);
        audit.record(s.userId(), s.email(), workspaceId, "MEMBER_ADDED", null, email + " as " + role, VaultFilter.currentIp());
        return members(workspaceId);
    }

    public List<VaultDtos.MemberDto> removeMember(long workspaceId, long userId) {
        Scope s = requireRole(workspaceId, "OWNER");
        String role = role(userId, workspaceId).orElse(null);
        if ("OWNER".equals(role)) {
            throw new VaultException(HttpStatus.BAD_REQUEST, "OWNER_STAYS", "The owner cannot be removed.");
        }
        String email = user(userId).map(VaultDtos.UserDto::email).orElse("user " + userId);
        jdbc.update("DELETE FROM vault_members WHERE workspace_id = ? AND user_id = ?", workspaceId, userId);
        audit.record(s.userId(), s.email(), workspaceId, "MEMBER_REMOVED", null, email, VaultFilter.currentIp());
        return members(workspaceId);
    }

    public List<VaultDtos.AuditEntry> auditLog(long workspaceId, int limit) {
        requireRole(workspaceId, "OWNER");
        return jdbc.query("""
                SELECT id, at, user_email, action, document_id, detail, ip FROM vault_audit
                WHERE workspace_id = ? ORDER BY at DESC, id DESC LIMIT ?""",
                (rs, i) -> new VaultDtos.AuditEntry(rs.getLong(1), rs.getTimestamp(2).toInstant(), rs.getString(3),
                        rs.getString(4), (Long) rs.getObject(5), rs.getString(6), rs.getString(7)),
                workspaceId, Math.max(1, Math.min(limit, 500)));
    }

    /** The signed-in user's own account activity (sign-ins, failed sign-ins). */
    public List<VaultDtos.AuditEntry> myActivity(int limit) {
        Scope s = requireUser();
        return jdbc.query("""
                SELECT id, at, user_email, action, document_id, detail, ip FROM vault_audit
                WHERE user_id = ? AND workspace_id IS NULL ORDER BY at DESC, id DESC LIMIT ?""",
                (rs, i) -> new VaultDtos.AuditEntry(rs.getLong(1), rs.getTimestamp(2).toInstant(), rs.getString(3),
                        rs.getString(4), (Long) rs.getObject(5), rs.getString(6), rs.getString(7)),
                s.userId(), Math.max(1, Math.min(limit, 200)));
    }

    // ------------------------------------------------------------ view tickets

    public VaultDtos.TicketResponse ticket(long documentId) {
        Scope s = Scope.current();
        if (!s.isPrivateWorkspace()) {
            throw new VaultException(HttpStatus.BAD_REQUEST, "NOT_PRIVATE", "Public documents open without a ticket.");
        }
        Integer ok = jdbc.queryForObject("SELECT count(*) FROM documents WHERE id = ? AND workspace_id = ?",
                Integer.class, documentId, s.workspaceId());
        if (ok == null || ok == 0) {
            throw VaultException.forbidden("This document is not in your current workspace.");
        }
        byte[] raw = new byte[24];
        random.nextBytes(raw);
        String t = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        Instant exp = Instant.now().plus(TICKET_TTL);
        tickets.values().removeIf(x -> x.expiresAt().isBefore(Instant.now()));
        tickets.put(t, new Ticket(s, documentId, exp));
        return new VaultDtos.TicketResponse(t, exp);
    }

    Optional<Ticket> redeem(String ticket, long documentId) {
        Ticket t = ticket == null ? null : tickets.get(ticket);
        if (t == null || t.expiresAt().isBefore(Instant.now()) || t.documentId() != documentId) return Optional.empty();
        return Optional.of(t);
    }

    // ------------------------------------------------------------ guards

    public Scope requireUser() {
        Scope s = Scope.current();
        if (!s.signedIn()) throw VaultException.unauthorized("Sign in to use the private vault.");
        return s;
    }

    public Scope requireRole(long workspaceId, String... allowed) {
        Scope s = requireUser();
        String role = role(s.userId(), workspaceId).orElseThrow(() -> VaultException.forbidden("You are not a member of this workspace."));
        if (!List.of(allowed).contains(role)) {
            throw VaultException.forbidden("Your role (" + role + ") does not allow this.");
        }
        return new Scope(s.userId(), s.email(), s.name(), workspaceId, role, s.privateMode());
    }

    static String normalizeEmail(String email) {
        return email == null ? "" : email.strip().toLowerCase(Locale.ROOT);
    }

    static String sha256(String s) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
