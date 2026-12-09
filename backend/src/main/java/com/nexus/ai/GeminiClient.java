package com.nexus.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.nexus.config.NexusProperties;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Minimal Gemini REST client (generateContent) using the JDK HTTP client; no extra dependencies. */
@Component
public class GeminiClient {

    private static final Logger log = LoggerFactory.getLogger(GeminiClient.class);

    public record Generation(String text, String model) {
    }

    private final NexusProperties.Ai settings;
    private final ObjectMapper mapper;
    private final HttpClient http;
    /** Model actually used; replaced once if the configured model is not available to this key. */
    private volatile String activeModel;
    /** Google's message for the most recent model failure, shown when every model fails. */
    private volatile String lastDetail = "";

    public GeminiClient(NexusProperties properties, ObjectMapper mapper) {
        this.settings = properties.getAi();
        this.mapper = mapper;
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
        this.activeModel = settings.getModel();
    }

    public boolean isConfigured() {
        return settings.isConfigured();
    }

    public String model() {
        return activeModel;
    }

    public Generation generate(String systemInstruction, String prompt, double temperature) {
        if (!isConfigured()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED",
                    "NEXUS AI is not configured. Add GEMINI_API_KEY to the backend environment.");
        }
        String first = activeModel;
        try {
            return call(first, systemInstruction, prompt, temperature);
        } catch (ModelUnavailable | ModelRateLimited e) {
            log.warn("Gemini model '{}' {}; trying other available models", first,
                    e instanceof ModelRateLimited ? "is rate-limited / has no free quota" : "is unavailable");
            AiException last = e instanceof ModelRateLimited ? rateLimited() : null;
            long deadline = System.nanoTime() + Duration.ofSeconds(55).toNanos();
            for (String candidate : discoverFlashModels()) {
                if (candidate.equals(first)) {
                    continue;
                }
                if (System.nanoTime() + Duration.ofSeconds(perAttemptSeconds()).toNanos() > deadline) {
                    break;
                }
                try {
                    Generation g = call(candidate, systemInstruction, prompt, temperature);
                    if (!candidate.equals(activeModel)) {
                        log.warn("Switching Gemini model to '{}'", candidate);
                        activeModel = candidate;
                    }
                    return g;
                } catch (ModelRateLimited r) {
                    last = rateLimited();
                } catch (ModelUnavailable u) {
                    // try the next one
                }
            }
            if (last != null) {
                throw last;
            }
            throw new AiException(HttpStatus.BAD_GATEWAY, "AI_MODEL_UNAVAILABLE",
                    "The AI models are busy or unavailable right now. Try again in a minute."
                            + (lastDetail.isBlank() ? "" : " (" + abbreviate(lastDetail) + ")"));
        }
    }

    private AiException rateLimited() {
        return new AiException(HttpStatus.TOO_MANY_REQUESTS, "AI_RATE_LIMITED",
                "The free AI quota is used up for the moment. Wait a minute and try again."
                        + (lastDetail.isBlank() ? "" : " (" + abbreviate(lastDetail) + ")"));
    }

    private static String abbreviate(String text) {
        String t = text.replaceAll("\\s+", " ").strip();
        return t.length() > 220 ? t.substring(0, 220) + "…" : t;
    }

    private Generation call(String model, String systemInstruction, String prompt, double temperature) {
        ObjectNode body = mapper.createObjectNode();
        body.putObject("systemInstruction").putArray("parts").addObject().put("text", systemInstruction);
        ArrayNode contents = body.putArray("contents");
        ObjectNode user = contents.addObject();
        user.put("role", "user");
        user.putArray("parts").addObject().put("text", prompt);
        ObjectNode config = body.putObject("generationConfig");
        config.put("temperature", temperature);
        config.put("maxOutputTokens", 2048);
        String lowerModel = model.toLowerCase(Locale.ROOT);
        if (lowerModel.contains("2.5-flash") && !lowerModel.contains("lite")) {
            // Answers come from retrieved passages; skipping "thinking" makes 2.5 Flash several times faster.
            config.putObject("thinkingConfig").put("thinkingBudget", 0);
        }

        HttpResponse<String> response = sendGenerate(model, HttpRequest.newBuilder()
                .uri(URI.create(settings.getEndpoint() + "/models/" + encode(model) + ":generateContent"))
                .timeout(Duration.ofSeconds(perAttemptSeconds()))
                .header("Content-Type", "application/json")
                .header("x-goog-api-key", settings.getApiKey())
                .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
                .build());

        int status = response.statusCode();
        if (status == 404) {
            throw new ModelUnavailable();
        }
        if (status == 429) {
            lastDetail = model + ": " + read(response.body()).path("error").path("message").asText("");
            log.warn("Gemini model '{}' returned 429: {}", model, lastDetail);
            throw new ModelRateLimited();
        }
        if (status == 400 && read(response.body()).path("error").path("message").asText("").toLowerCase(Locale.ROOT).contains("thinking")) {
            lastDetail = model + ": " + read(response.body()).path("error").path("message").asText("");
            throw new ModelUnavailable();
        }
        if (status == 500 || status == 502 || status == 503 || status == 504) {
            lastDetail = model + ": HTTP " + status + " " + read(response.body()).path("error").path("message").asText("");
            log.warn("Gemini model '{}' busy/unavailable: {}", model, lastDetail);
            throw new ModelUnavailable();
        }
        if (status != 200) {
            throw failure(status, response.body());
        }
        JsonNode root = read(response.body());
        JsonNode candidate = root.path("candidates").path(0);
        StringBuilder text = new StringBuilder();
        for (JsonNode part : candidate.path("content").path("parts")) {
            if (!part.path("thought").asBoolean(false) && part.hasNonNull("text")) {
                text.append(part.get("text").asText());
            }
        }
        if (text.isEmpty()) {
            String reason = candidate.path("finishReason").asText(root.path("promptFeedback").path("blockReason").asText(""));
            throw new AiException(HttpStatus.BAD_GATEWAY, "AI_EMPTY_ANSWER",
                    "The AI returned no answer" + (reason.isBlank() ? "." : " (" + reason + ").") + " Try rephrasing the question.");
        }
        return new Generation(text.toString().strip(), model);
    }

    /** Lists the Flash models this key can use for generateContent, best candidates first. */
    private List<String> discoverFlashModels() {
        try {
            HttpResponse<String> response = send(HttpRequest.newBuilder()
                    .uri(URI.create(settings.getEndpoint() + "/models?pageSize=200"))
                    .timeout(Duration.ofSeconds(15))
                    .header("x-goog-api-key", settings.getApiKey())
                    .GET()
                    .build());
            if (response.statusCode() != 200) {
                return List.of();
            }
            List<String> flash = new ArrayList<>();
            List<String> lite = new ArrayList<>();
            for (JsonNode m : read(response.body()).path("models")) {
                String name = m.path("name").asText("").replaceFirst("^models/", "");
                boolean generates = false;
                for (JsonNode method : m.path("supportedGenerationMethods")) {
                    generates |= "generateContent".equals(method.asText());
                }
                String lower = name.toLowerCase(Locale.ROOT);
                if (generates && lower.startsWith("gemini") && lower.contains("flash")
                        && !lower.contains("image") && !lower.contains("tts") && !lower.contains("live")
                        && !lower.contains("audio") && !lower.contains("exp") && !lower.contains("thinking")) {
                    (lower.contains("lite") ? lite : flash).add(name);
                }
            }
            // Reverse order puts "-latest" aliases and newer versions first; Lite models are the fallback.
            flash.sort((a, b) -> b.compareTo(a));
            lite.sort((a, b) -> b.compareTo(a));
            List<String> all = new ArrayList<>(flash);
            all.addAll(lite);
            return all.size() > 8 ? all.subList(0, 8) : all;
        } catch (RuntimeException e) {
            log.warn("Could not list Gemini models: {}", e.getMessage());
            return List.of();
        }
    }

    private int perAttemptSeconds() {
        return Math.max(10, Math.min(25, settings.getTimeoutSeconds()));
    }

    /** Like send, but a timeout counts as "this model is unavailable" so the next model is tried. */
    private HttpResponse<String> sendGenerate(String model, HttpRequest request) {
        try {
            return send(request);
        } catch (AiException e) {
            if ("AI_TIMEOUT".equals(e.getError())) {
                lastDetail = model + ": no reply within " + perAttemptSeconds() + " s";
                log.warn("Gemini model '{}' timed out", model);
                throw new ModelUnavailable();
            }
            throw e;
        }
    }

    private HttpResponse<String> send(HttpRequest request) {
        try {
            return http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (java.net.http.HttpTimeoutException e) {
            throw new AiException(HttpStatus.GATEWAY_TIMEOUT, "AI_TIMEOUT",
                    "The AI took too long to answer. Try again.", e);
        } catch (IOException e) {
            throw new AiException(HttpStatus.BAD_GATEWAY, "AI_UNREACHABLE",
                    "Could not reach the AI service. Try again in a moment.", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_INTERRUPTED", "The AI request was interrupted.", e);
        }
    }

    private AiException failure(int status, String body) {
        String detail = read(body).path("error").path("message").asText("");
        log.warn("Gemini returned HTTP {}: {}", status, detail);
        if (status == 400 && detail.toLowerCase(Locale.ROOT).contains("api key") || status == 401 || status == 403) {
            return new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_KEY_INVALID",
                    "The GEMINI_API_KEY on the backend was rejected. Check the key in Render.");
        }
        return new AiException(HttpStatus.BAD_GATEWAY, "AI_ERROR",
                "The AI service returned an error (HTTP " + status + "). Try again.");
    }

    private JsonNode read(String json) {
        try {
            return mapper.readTree(json == null || json.isBlank() ? "{}" : json);
        } catch (IOException e) {
            return mapper.createObjectNode();
        }
    }

    private static String encode(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private static final class ModelUnavailable extends RuntimeException {
        ModelUnavailable() {
            super(null, null, false, false);
        }
    }

    private static final class ModelRateLimited extends RuntimeException {
        ModelRateLimited() {
            super(null, null, false, false);
        }
    }
}
