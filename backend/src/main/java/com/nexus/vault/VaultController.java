package com.nexus.vault;

import com.nexus.service.DocumentService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/vault")
@Tag(name = "Private Knowledge Vault", description = "Optional accounts, private workspaces, members and audit log")
public class VaultController {

    private final VaultService vault;
    private final DocumentService documents;
    private final OAuthService oauth;

    public VaultController(VaultService vault, DocumentService documents, OAuthService oauth) {
        this.vault = vault;
        this.documents = documents;
        this.oauth = oauth;
    }

    private static ResponseEntity<Void> redirect(String url) {
        return ResponseEntity.status(HttpStatus.FOUND).location(URI.create(url)).build();
    }

    @GetMapping("/oauth/providers")
    @Operation(summary = "Which outside sign-in buttons (Google, Microsoft, GitHub) are set up on this server")
    public Map<String, Boolean> providers() {
        return oauth.enabledProviders();
    }

    @GetMapping("/oauth/{provider}/start")
    @Operation(summary = "Start signing in with Google, Microsoft or GitHub (browser redirect)")
    public ResponseEntity<Void> oauthStart(@PathVariable String provider, @RequestParam("return") String returnTo, HttpServletRequest r) {
        return redirect(oauth.start(provider, returnTo, r));
    }

    @GetMapping("/oauth/{provider}/callback")
    public ResponseEntity<Void> oauthCallback(@PathVariable String provider,
                                              @RequestParam(required = false) String code,
                                              @RequestParam(required = false) String state,
                                              @RequestParam(required = false) String error,
                                              @RequestParam(name = "error_description", required = false) String errorDescription,
                                              HttpServletRequest r) {
        return redirect(oauth.callback(provider, code, state, error, errorDescription, ip(r)));
    }

    @PostMapping("/oauth/redeem")
    @Operation(summary = "Swap the one-time code from an outside sign-in for a NEXUS session")
    public VaultDtos.SessionResponse oauthRedeem(@RequestBody Map<String, String> body) {
        return oauth.redeem(body.get("code"));
    }

    private static String ip(HttpServletRequest r) {
        String f = r.getHeader("X-Forwarded-For");
        return f != null && !f.isBlank() ? f.split(",")[0].strip() : r.getRemoteAddr();
    }

    @PostMapping("/register")
    @Operation(summary = "Create an account (optional — the public library works without one)")
    public VaultDtos.SessionResponse register(@Valid @RequestBody VaultDtos.RegisterRequest body, HttpServletRequest r) {
        return vault.register(body, ip(r));
    }

    @PostMapping("/login")
    public VaultDtos.SessionResponse login(@Valid @RequestBody VaultDtos.LoginRequest body, HttpServletRequest r) {
        return vault.login(body, ip(r));
    }

    @PostMapping("/logout")
    public Map<String, Boolean> logout(HttpServletRequest r) {
        vault.logout(VaultFilter.bearer(r));
        return Map.of("ok", true);
    }

    @GetMapping("/me")
    public VaultDtos.MeResponse me() {
        return vault.me();
    }

    @GetMapping("/activity")
    @Operation(summary = "Your own sign-in activity")
    public List<VaultDtos.AuditEntry> activity(@RequestParam(defaultValue = "50") int limit) {
        return vault.myActivity(limit);
    }

    @PostMapping("/workspaces")
    public VaultDtos.WorkspaceDto create(@Valid @RequestBody VaultDtos.CreateWorkspaceRequest body) {
        return vault.createWorkspace(body.name());
    }

    @DeleteMapping("/workspaces/{id}")
    @Operation(summary = "Delete a workspace and all its documents (owner only)")
    public Map<String, Object> delete(@PathVariable long id) {
        vault.requireRole(id, "OWNER");
        vault.requireNotPersonal(id, "My documents cannot be deleted. Delete its documents instead.");
        List<Long> ids = vault.documentIds(id);
        for (Long doc : ids) {
            documents.deleteUnchecked(doc);
        }
        vault.deleteWorkspaceRow(id);
        return Map.of("deleted", true, "documentsDeleted", ids.size());
    }

    @GetMapping("/workspaces/{id}/members")
    public List<VaultDtos.MemberDto> members(@PathVariable long id) {
        return vault.members(id);
    }

    @PostMapping("/workspaces/{id}/members")
    @Operation(summary = "Give an existing NEXUS account access (EDITOR or VIEWER)")
    public List<VaultDtos.MemberDto> addMember(@PathVariable long id, @Valid @RequestBody VaultDtos.AddMemberRequest body) {
        return vault.addMember(id, body);
    }

    @DeleteMapping("/workspaces/{id}/members/{userId}")
    public List<VaultDtos.MemberDto> removeMember(@PathVariable long id, @PathVariable long userId) {
        return vault.removeMember(id, userId);
    }

    @GetMapping("/workspaces/{id}/audit")
    @Operation(summary = "Audit log of a workspace (owner only)")
    public List<VaultDtos.AuditEntry> audit(@PathVariable long id, @RequestParam(defaultValue = "200") int limit) {
        return vault.auditLog(id, limit);
    }

    @PostMapping("/tickets")
    @Operation(summary = "Short-lived link to open one private document in a new browser tab")
    public VaultDtos.TicketResponse ticket(@RequestBody VaultDtos.TicketRequest body) {
        return vault.ticket(body.documentId());
    }
}
