package com.nexus.vault;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Resolves the caller for every API request: optional bearer session, the workspace they are working in
 * (X-Nexus-Workspace; absent = their own personal library, or no documents when signed out), private mode (X-Nexus-Private: 1), or a short-lived
 * ticket for opening one private PDF in a new tab. Runs inside Spring MVC so errors get normal JSON + CORS.
 */
@Component
public class VaultFilter implements HandlerInterceptor {

    private static final Pattern FILE_PATH = Pattern.compile("^/api/documents/(\\d+)/(view|download)$");
    private static final ThreadLocal<String> IP = new ThreadLocal<>();

    private final VaultService vault;

    public VaultFilter(VaultService vault) {
        this.vault = vault;
    }

    static String currentIp() {
        return IP.get();
    }

    static String bearer(HttpServletRequest request) {
        String h = request.getHeader("Authorization");
        return h != null && h.regionMatches(true, 0, "Bearer ", 0, 7) ? h.substring(7).strip() : null;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }
        String forwarded = request.getHeader("X-Forwarded-For");
        IP.set(forwarded != null && !forwarded.isBlank() ? forwarded.split(",")[0].strip() : request.getRemoteAddr());
        boolean privateMode = "1".equals(request.getHeader("X-Nexus-Private"));
        com.nexus.classpulse.ClassContext.set(request.getHeader("X-Nexus-Class"));

        Matcher file = FILE_PATH.matcher(request.getRequestURI());
        String ticket = request.getParameter("ticket");
        if (file.matches() && ticket != null) {
            VaultService.Ticket t = vault.redeem(ticket, Long.parseLong(file.group(1)))
                    .orElseThrow(() -> VaultException.forbidden("This link has expired. Open the document again from NEXUS."));
            Scope.set(t.scope());
            return true;
        }

        var user = vault.userForToken(bearer(request)).orElse(null);
        String ws = request.getHeader("X-Nexus-Workspace");
        Long workspaceId = null;
        String role = null;
        if (ws != null && !ws.isBlank() && !"public".equalsIgnoreCase(ws.strip())) {
            try {
                workspaceId = Long.parseLong(ws.strip());
            } catch (NumberFormatException e) {
                throw VaultException.forbidden("Unknown workspace.");
            }
            if (user == null) {
                throw VaultException.unauthorized("Your session has expired. Sign in again to open this private workspace.");
            }
            long wid = workspaceId;
            role = vault.role(user.id(), wid).orElseThrow(() -> VaultException.forbidden("You are not a member of this workspace."));
        }
        if (workspaceId == null && user != null) {
            // Signed in without picking a workspace: their own private "My documents" library.
            workspaceId = vault.personalWorkspace(user.id());
            role = "OWNER";
        }
        Scope.set(new Scope(user == null ? null : user.id(), user == null ? null : user.email(),
                user == null ? null : user.name(), workspaceId, role, privateMode));
        return true;
    }

    @Override
    public void afterCompletion(HttpServletRequest request, HttpServletResponse response, Object handler, Exception ex) {
        Scope.clear();
        IP.remove();
        com.nexus.classpulse.ClassContext.clear();
    }
}
