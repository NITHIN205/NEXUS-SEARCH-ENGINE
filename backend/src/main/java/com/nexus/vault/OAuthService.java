package com.nexus.vault;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nexus.config.NexusProperties;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;

/**
 * Sign in with Google, Microsoft or GitHub (OAuth 2.0 authorization-code flow, run entirely on the server).
 * <p>
 * The browser goes to {@code /start}, the provider sends it back to {@code /callback}, the server swaps the code for
 * the user's identity (directly with the provider, over TLS, using the client secret), makes a NEXUS session and
 * sends the browser back to the site with a one-time code that the page swaps for the session.
 * A provider is switched on by setting its client id and secret (for example GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).
 */
@Service
public class OAuthService {

    private static final Logger log = LoggerFactory.getLogger(OAuthService.class);
    private static final Duration STATE_TTL = Duration.ofMinutes(10);
    private static final Duration LOGIN_CODE_TTL = Duration.ofMinutes(2);
    /** Tenant of personal Microsoft accounts (outlook.com, hotmail.com, live.com): their emails are verified. */
    private static final String MSA_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";

    record Provider(String id, String clientId, String clientSecret) {
        boolean enabled() {
            return !clientId.isBlank() && !clientSecret.isBlank();
        }
    }

    record Pending(String provider, String returnTo, String redirectUri, String nonce, Instant expiresAt) {
    }

    record Issued(VaultDtos.SessionResponse session, Instant expiresAt) {
    }

    record Identity(String subject, String email, boolean emailVerified, String name) {
    }

    private final VaultService vault;
    private final NexusProperties properties;
    private final ObjectMapper mapper;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final SecureRandom random = new SecureRandom();
    private final Map<String, Provider> providers = new LinkedHashMap<>();
    private final Map<String, Pending> pending = new ConcurrentHashMap<>();
    private final Map<String, Issued> issued = new ConcurrentHashMap<>();
    private final String publicUrl;

    public OAuthService(VaultService vault, NexusProperties properties, ObjectMapper mapper,
                        @Value("${nexus.auth.public-url:}") String publicUrl,
                        @Value("${nexus.auth.google.client-id:}") String googleId,
                        @Value("${nexus.auth.google.client-secret:}") String googleSecret,
                        @Value("${nexus.auth.microsoft.client-id:}") String microsoftId,
                        @Value("${nexus.auth.microsoft.client-secret:}") String microsoftSecret,
                        @Value("${nexus.auth.github.client-id:}") String githubId,
                        @Value("${nexus.auth.github.client-secret:}") String githubSecret) {
        this.vault = vault;
        this.properties = properties;
        this.mapper = mapper;
        this.publicUrl = publicUrl.strip().replaceAll("/+$", "");
        providers.put("google", new Provider("google", googleId.strip(), googleSecret.strip()));
        providers.put("microsoft", new Provider("microsoft", microsoftId.strip(), microsoftSecret.strip()));
        providers.put("github", new Provider("github", githubId.strip(), githubSecret.strip()));
    }

    /** Which sign-in buttons work on this server. */
    public Map<String, Boolean> enabledProviders() {
        return providers.values().stream().collect(Collectors.toMap(Provider::id, Provider::enabled, (a, b) -> a, LinkedHashMap::new));
    }

    // ------------------------------------------------------------ step 1: send the browser to the provider

    public String start(String providerId, String returnTo, HttpServletRequest request) {
        Provider p = provider(providerId);
        String origin = allowedOrigin(returnTo);
        if (!p.enabled()) {
            return back(origin, null, VaultService.label(p.id()) + " sign-in is not set up on this server yet.");
        }
        cleanUp();
        String state = randomToken(24);
        String nonce = randomToken(16);
        String redirectUri = backendUrl(request) + "/api/vault/oauth/" + p.id() + "/callback";
        pending.put(state, new Pending(p.id(), origin, redirectUri, nonce, Instant.now().plus(STATE_TTL)));
        return switch (p.id()) {
            case "google" -> "https://accounts.google.com/o/oauth2/v2/auth?" + form(Map.of(
                    "client_id", p.clientId(), "redirect_uri", redirectUri, "response_type", "code",
                    "scope", "openid email profile", "state", state, "nonce", nonce, "prompt", "select_account"));
            case "microsoft" -> "https://login.microsoftonline.com/common/oauth2/v2.0/authorize?" + form(Map.of(
                    "client_id", p.clientId(), "redirect_uri", redirectUri, "response_type", "code", "response_mode", "query",
                    "scope", "openid email profile", "state", state, "nonce", nonce, "prompt", "select_account"));
            default -> "https://github.com/login/oauth/authorize?" + form(Map.of(
                    "client_id", p.clientId(), "redirect_uri", redirectUri, "scope", "read:user user:email",
                    "state", state, "allow_signup", "true"));
        };
    }

    // ------------------------------------------------------------ step 2: the provider sends the browser back

    /** Returns the site address to send the browser to: with a one-time login code, or with an error message. */
    public String callback(String providerId, String code, String state, String error, String errorDescription, String ip) {
        Pending pend = state == null ? null : pending.remove(state);
        if (pend == null || pend.expiresAt().isBefore(Instant.now()) || !pend.provider().equals(providerId)) {
            String fallback = properties.getCors().getAllowedOrigins().stream().findFirst().orElse("/");
            return back(fallback, null, "That sign-in link has expired. Please try again.");
        }
        if (error != null) {
            boolean cancelled = error.contains("denied") || error.contains("cancel");
            log.info("{} sign-in returned {}: {}", providerId, error, errorDescription);
            return back(pend.returnTo(), null, cancelled ? "Sign-in was cancelled." : VaultService.label(providerId) + " could not sign you in. Please try again.");
        }
        if (code == null || code.isBlank()) {
            return back(pend.returnTo(), null, "Sign-in did not finish. Please try again.");
        }
        try {
            Provider p = provider(providerId);
            Identity id = switch (p.id()) {
                case "google" -> google(p, code, pend);
                case "microsoft" -> microsoft(p, code, pend);
                default -> github(p, code, pend);
            };
            VaultDtos.SessionResponse session = vault.externalSignIn(p.id(), id.subject(), id.email(), id.emailVerified(), id.name(), ip);
            String loginCode = randomToken(24);
            issued.put(loginCode, new Issued(session, Instant.now().plus(LOGIN_CODE_TTL)));
            return back(pend.returnTo(), loginCode, null);
        } catch (VaultException e) {
            return back(pend.returnTo(), null, e.getMessage());
        } catch (Exception e) {
            log.warn("{} sign-in failed", providerId, e);
            return back(pend.returnTo(), null, VaultService.label(providerId) + " sign-in failed. Please try again.");
        }
    }

    // ------------------------------------------------------------ step 3: the page swaps the code for its session

    public VaultDtos.SessionResponse redeem(String loginCode) {
        Issued i = loginCode == null ? null : issued.remove(loginCode);
        if (i == null || i.expiresAt().isBefore(Instant.now())) {
            throw VaultException.unauthorized("This sign-in has expired. Please sign in again.");
        }
        return i.session();
    }

    // ------------------------------------------------------------ providers

    private Identity google(Provider p, String code, Pending pend) throws Exception {
        JsonNode token = postForm("https://oauth2.googleapis.com/token", Map.of("code", code, "client_id", p.clientId(),
                "client_secret", p.clientSecret(), "redirect_uri", pend.redirectUri(), "grant_type", "authorization_code"));
        JsonNode c = idTokenClaims(token, p, pend);
        String iss = c.path("iss").asText();
        if (!iss.equals("https://accounts.google.com") && !iss.equals("accounts.google.com")) {
            throw new IllegalStateException("Unexpected Google issuer " + iss);
        }
        return new Identity(c.path("sub").asText(), c.path("email").asText(null),
                c.path("email_verified").asBoolean(false), c.path("name").asText(null));
    }

    private Identity microsoft(Provider p, String code, Pending pend) throws Exception {
        JsonNode token = postForm("https://login.microsoftonline.com/common/oauth2/v2.0/token", Map.of("code", code,
                "client_id", p.clientId(), "client_secret", p.clientSecret(), "redirect_uri", pend.redirectUri(),
                "grant_type", "authorization_code", "scope", "openid email profile"));
        JsonNode c = idTokenClaims(token, p, pend);
        String tid = c.path("tid").asText();
        String oid = c.path("oid").asText(c.path("sub").asText());
        if (!c.path("iss").asText().startsWith("https://login.microsoftonline.com/") || tid.isBlank()) {
            throw new IllegalStateException("Unexpected Microsoft issuer " + c.path("iss").asText());
        }
        String email = c.path("email").asText(null);
        if (email == null || !email.contains("@")) email = c.path("preferred_username").asText(null);
        // Personal Microsoft accounts own their email; work and school tenants can set any email, so those are not
        // trusted to take over an existing NEXUS account with the same address.
        return new Identity(tid + ":" + oid, email, MSA_TENANT.equals(tid), c.path("name").asText(null));
    }

    private Identity github(Provider p, String code, Pending pend) throws Exception {
        JsonNode token = postForm("https://github.com/login/oauth/access_token", Map.of("code", code,
                "client_id", p.clientId(), "client_secret", p.clientSecret(), "redirect_uri", pend.redirectUri()));
        String access = token.path("access_token").asText("");
        if (access.isBlank()) throw new IllegalStateException("GitHub returned no access token: " + token.path("error").asText());
        JsonNode user = getJson("https://api.github.com/user", access);
        JsonNode emails = getJson("https://api.github.com/user/emails", access);
        String email = null;
        for (JsonNode e : emails) {
            if (e.path("verified").asBoolean(false) && (email == null || e.path("primary").asBoolean(false))) {
                email = e.path("email").asText();
            }
        }
        String name = user.path("name").asText("");
        return new Identity(user.path("id").asText(), email, email != null, name.isBlank() ? user.path("login").asText(null) : name);
    }

    /**
     * Claims of an ID token received directly from the provider's token endpoint over TLS (OpenID Connect Core
     * 3.1.3.7 lets the client use TLS server validation instead of checking the token's signature).
     */
    private JsonNode idTokenClaims(JsonNode tokenResponse, Provider p, Pending pend) throws Exception {
        String idToken = tokenResponse.path("id_token").asText("");
        String[] parts = idToken.split("\\.");
        if (parts.length < 2) throw new IllegalStateException("No ID token: " + tokenResponse.path("error").asText());
        JsonNode c = mapper.readTree(Base64.getUrlDecoder().decode(parts[1]));
        if (!p.clientId().equals(c.path("aud").asText())) throw new IllegalStateException("ID token is for another app");
        if (c.path("exp").asLong(0) < Instant.now().getEpochSecond()) throw new IllegalStateException("ID token expired");
        if (!pend.nonce().equals(c.path("nonce").asText())) throw new IllegalStateException("ID token nonce mismatch");
        return c;
    }

    private JsonNode postForm(String url, Map<String, String> fields) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(15))
                .header("Content-Type", "application/x-www-form-urlencoded").header("Accept", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(form(fields))).build();
        HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
        JsonNode body = mapper.readTree(res.body());
        if (res.statusCode() >= 400) {
            throw new IllegalStateException("Token request failed (" + res.statusCode() + "): " + body.path("error").asText()
                    + " " + body.path("error_description").asText());
        }
        return body;
    }

    private JsonNode getJson(String url, String accessToken) throws Exception {
        HttpRequest req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(15))
                .header("Authorization", "Bearer " + accessToken).header("Accept", "application/vnd.github+json")
                .header("User-Agent", "NEXUS-Search").GET().build();
        HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() >= 400) throw new IllegalStateException("GitHub API " + url + " returned " + res.statusCode());
        return mapper.readTree(res.body());
    }

    // ------------------------------------------------------------ helpers

    private Provider provider(String id) {
        Provider p = providers.get(id == null ? "" : id.toLowerCase(Locale.ROOT));
        if (p == null) throw new VaultException(HttpStatus.NOT_FOUND, "UNKNOWN_PROVIDER", "Unknown sign-in provider.");
        return p;
    }

    /** Only the site's own addresses (the CORS origins) may receive a login code — never an outside site. */
    private String allowedOrigin(String returnTo) {
        String wanted = returnTo == null ? "" : returnTo.strip().replaceAll("/+$", "");
        for (String o : properties.getCors().getAllowedOrigins()) {
            if (o.strip().replaceAll("/+$", "").equalsIgnoreCase(wanted)) return o.strip().replaceAll("/+$", "");
        }
        throw new VaultException(HttpStatus.BAD_REQUEST, "BAD_RETURN", "Sign-in can only return to the NEXUS site.");
    }

    private String backendUrl(HttpServletRequest r) {
        if (!publicUrl.isEmpty()) return publicUrl;
        String proto = header(r, "X-Forwarded-Proto", r.getScheme());
        String host = header(r, "X-Forwarded-Host", header(r, "Host", r.getServerName() + ":" + r.getServerPort()));
        return proto.split(",")[0].strip() + "://" + host.split(",")[0].strip();
    }

    private static String header(HttpServletRequest r, String name, String fallback) {
        String v = r.getHeader(name);
        return v == null || v.isBlank() ? fallback : v;
    }

    private static String back(String origin, String loginCode, String error) {
        String base = origin.replaceAll("/+$", "") + "/#/vault?";
        return loginCode != null ? base + "login=" + enc(loginCode) : base + "signin_error=" + enc(error);
    }

    private static String form(Map<String, String> fields) {
        return fields.entrySet().stream().map(e -> enc(e.getKey()) + "=" + enc(e.getValue())).collect(Collectors.joining("&"));
    }

    private static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8);
    }

    private String randomToken(int bytes) {
        byte[] raw = new byte[bytes];
        random.nextBytes(raw);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    }

    private void cleanUp() {
        Instant now = Instant.now();
        pending.values().removeIf(x -> x.expiresAt().isBefore(now));
        issued.values().removeIf(x -> x.expiresAt().isBefore(now));
    }
}
