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
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Groq (OpenAI-compatible chat completions) client. Used instead of Gemini when GROQ_API_KEY is set.
 * If the preferred model is retired, busy or rate-limited, other available chat models are tried.
 */
@Component
public class GroqClient {

    private static final Logger log = LoggerFactory.getLogger(GroqClient.class);
    /** Good general-purpose chat models, best first; only ones the key can see are used. */
    private static final List<String> PREFERRED = List.of(
            "openai/gpt-oss-120b", "llama-3.3-70b-versatile", "openai/gpt-oss-20b",
            "meta-llama/llama-4-maverick-17b-128e-instruct", "meta-llama/llama-4-scout-17b-16e-instruct",
            "llama-3.1-8b-instant");

    private final NexusProperties.Groq settings;
    private final ObjectMapper mapper;
    private final HttpClient http;
    private volatile String activeModel;
    private volatile String lastDetail = "";

    public GroqClient(NexusProperties properties, ObjectMapper mapper) {
        this.settings = properties.getGroq();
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

    public GeminiClient.Generation generate(String systemInstruction, String prompt, double temperature) {
        Set<String> candidates = new LinkedHashSet<>();
        candidates.add(activeModel);
        boolean listed = false;
        AiException rateLimited = null;
        long deadline = System.nanoTime() + Duration.ofSeconds(55).toNanos();
        for (int round = 0; round < 2; round++) {
            for (String model : new ArrayList<>(candidates)) {
                if (System.nanoTime() + Duration.ofSeconds(20).toNanos() > deadline) {
                    break;
                }
                try {
                    String text = call(model, systemInstruction, prompt, temperature);
                    if (!model.equals(activeModel)) {
                        log.warn("Switching Groq model to '{}'", model);
                        activeModel = model;
                    }
                    return new GeminiClient.Generation(text, model);
                } catch (RateLimited e) {
                    rateLimited = new AiException(HttpStatus.TOO_MANY_REQUESTS, "AI_RATE_LIMITED",
                            "The free AI quota is used up for the moment. Wait a minute and try again.");
                } catch (TryNext e) {
                    // fall through to the next model
                }
                candidates.remove(model);
            }
            if (listed) {
                break;
            }
            candidates.addAll(availableModels());
            listed = true;
        }
        if (rateLimited != null) {
            throw rateLimited;
        }
        throw new AiException(HttpStatus.BAD_GATEWAY, "AI_MODEL_UNAVAILABLE",
                "The AI models are busy or unavailable right now. Try again in a minute."
                        + (lastDetail.isBlank() ? "" : " (" + abbreviate(lastDetail) + ")"));
    }

    /** One message of a chat conversation sent to the model. */
    public record ChatTurn(String role, String content) {
    }

    /**
     * Streams a chat completion, calling {@code onDelta} with each piece of text as it arrives. Falls back to the
     * next available model if one is busy, rate-limited or retired — but only before the first token, so the
     * user never sees two answers mixed. Returns the full text and the model used.
     */
    public GeminiClient.Generation stream(List<ChatTurn> turns, double temperature, int maxTokens,
                                          java.util.function.Consumer<String> onDelta,
                                          java.util.function.BooleanSupplier cancelled) {
        return stream(turns, temperature, maxTokens, "low", onDelta, cancelled);
    }

    /** Same as above, with how hard reasoning models should think first ("low", "medium" or "high"). */
    public GeminiClient.Generation stream(List<ChatTurn> turns, double temperature, int maxTokens, String reasoningEffort,
                                          java.util.function.Consumer<String> onDelta,
                                          java.util.function.BooleanSupplier cancelled) {
        List<String> candidates = new ArrayList<>();
        candidates.add(activeModel);
        boolean listed = false;
        AiException rateLimited = null;
        for (int i = 0; i < candidates.size() && i < 6; i++) {
            String model = candidates.get(i);
            try {
                String text = streamOnce(model, turns, temperature, maxTokens, reasoningEffort, onDelta, cancelled);
                if (!model.equals(activeModel)) {
                    log.warn("Switching Groq model to '{}'", model);
                    activeModel = model;
                }
                return new GeminiClient.Generation(text, model);
            } catch (RateLimited e) {
                rateLimited = new AiException(HttpStatus.TOO_MANY_REQUESTS, "AI_RATE_LIMITED",
                        "The free AI quota is used up for the moment. Wait a minute and try again.");
            } catch (TryNext e) {
                // next model
            }
            if (i == candidates.size() - 1 && !listed) {
                listed = true;
                for (String m : availableModels()) {
                    if (!candidates.contains(m)) candidates.add(m);
                }
            }
        }
        if (rateLimited != null) throw rateLimited;
        throw new AiException(HttpStatus.BAD_GATEWAY, "AI_UNAVAILABLE",
                "The AI service did not answer (" + lastDetail + "). Try again in a moment.");
    }

    private String streamOnce(String model, List<ChatTurn> turns, double temperature, int maxTokens,
                              String reasoningEffort,
                              java.util.function.Consumer<String> onDelta,
                              java.util.function.BooleanSupplier cancelled) {
        ObjectNode body = mapper.createObjectNode();
        body.put("model", model);
        body.put("temperature", temperature);
        body.put("max_completion_tokens", maxTokens);
        body.put("stream", true);
        if (model.contains("gpt-oss")) {
            body.put("reasoning_effort", reasoningEffort == null ? "low" : reasoningEffort);
        }
        ArrayNode messages = body.putArray("messages");
        for (ChatTurn t : turns) messages.addObject().put("role", t.role()).put("content", t.content());

        HttpResponse<java.io.InputStream> response;
        try {
            response = http.send(HttpRequest.newBuilder()
                            .uri(URI.create(settings.getEndpoint() + "/chat/completions"))
                            .timeout(Duration.ofSeconds(30))
                            .header("Content-Type", "application/json")
                            .header("Accept", "text/event-stream")
                            .header("Authorization", "Bearer " + settings.getApiKey())
                            .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
                            .build(),
                    HttpResponse.BodyHandlers.ofInputStream());
        } catch (HttpTimeoutException e) {
            lastDetail = model + ": no reply within 30 s";
            throw new TryNext();
        } catch (IOException e) {
            throw new AiException(HttpStatus.BAD_GATEWAY, "AI_UNREACHABLE", "Could not reach the AI service. Try again in a moment.", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_INTERRUPTED", "The AI request was interrupted.", e);
        }
        int status = response.statusCode();
        if (status != 200) {
            String err;
            try (java.io.InputStream in = response.body()) {
                err = new String(in.readNBytes(20_000), StandardCharsets.UTF_8);
            } catch (IOException e) {
                err = "";
            }
            String detail = read(err).path("error").path("message").asText("");
            if (status == 401 || status == 403) {
                throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_KEY_INVALID",
                        "The GROQ_API_KEY on the backend was rejected. Check the key in Render.");
            }
            lastDetail = model + ": HTTP " + status + " " + detail;
            log.warn("Groq stream on '{}' failed: {}", model, lastDetail);
            if (status == 429) throw new RateLimited();
            throw new TryNext();
        }
        StringBuilder full = new StringBuilder();
        java.io.InputStream in = response.body();
        // Watchdog: a stalled stream is closed after 150 s so the request thread is never stuck.
        Thread watchdog = new Thread(() -> {
            try {
                Thread.sleep(150_000);
                in.close();
            } catch (InterruptedException | IOException ignored) {
                // finished normally
            }
        }, "groq-stream-watchdog");
        watchdog.setDaemon(true);
        watchdog.start();
        try (java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.InputStreamReader(in, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                if (cancelled.getAsBoolean()) break;
                if (!line.startsWith("data:")) continue;
                String data = line.substring(5).strip();
                if (data.equals("[DONE]")) break;
                JsonNode chunk = read(data);
                if (chunk.has("error")) {
                    lastDetail = model + ": " + chunk.path("error").path("message").asText("stream error");
                    if (full.length() == 0) throw new TryNext();
                    break;
                }
                String delta = chunk.path("choices").path(0).path("delta").path("content").asText("");
                if (!delta.isEmpty()) {
                    full.append(delta);
                    onDelta.accept(delta);
                }
            }
        } catch (IOException e) {
            if (full.length() == 0) {
                lastDetail = model + ": stream broke (" + e.getMessage() + ")";
                throw new TryNext();
            }
            log.warn("Groq stream ended early after {} chars: {}", full.length(), e.getMessage());
        } finally {
            watchdog.interrupt();
        }
        if (full.length() == 0 && !cancelled.getAsBoolean()) {
            lastDetail = model + ": empty answer";
            throw new TryNext();
        }
        return full.toString();
    }

    /** Per-thread override for long outputs (research reports): {maxTokens, timeoutSeconds}. */
    static final ThreadLocal<int[]> LONG_OUTPUT = new ThreadLocal<>();

    private String call(String model, String systemInstruction, String prompt, double temperature) {
        int[] budget = LONG_OUTPUT.get();
        int maxTokens = budget == null ? 2048 : budget[0];
        int timeoutSec = budget == null ? 20 : budget[1];
        ObjectNode body = mapper.createObjectNode();
        body.put("model", model);
        body.put("temperature", temperature);
        body.put("max_completion_tokens", maxTokens);
        if (model.contains("gpt-oss")) {
            body.put("reasoning_effort", "low");
        }
        ArrayNode messages = body.putArray("messages");
        messages.addObject().put("role", "system").put("content", systemInstruction);
        messages.addObject().put("role", "user").put("content", prompt);

        HttpResponse<String> response;
        try {
            response = http.send(HttpRequest.newBuilder()
                            .uri(URI.create(settings.getEndpoint() + "/chat/completions"))
                            .timeout(Duration.ofSeconds(timeoutSec))
                            .header("Content-Type", "application/json")
                            .header("Authorization", "Bearer " + settings.getApiKey())
                            .POST(HttpRequest.BodyPublishers.ofString(body.toString()))
                            .build(),
                    HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (HttpTimeoutException e) {
            lastDetail = model + ": no reply within " + timeoutSec + " s";
            throw new TryNext();
        } catch (IOException e) {
            throw new AiException(HttpStatus.BAD_GATEWAY, "AI_UNREACHABLE",
                    "Could not reach the AI service. Try again in a moment.", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_INTERRUPTED", "The AI request was interrupted.", e);
        }
        int status = response.statusCode();
        String detail = read(response.body()).path("error").path("message").asText("");
        if (status == 401 || status == 403) {
            log.warn("Groq rejected the key: {}", detail);
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_KEY_INVALID",
                    "The GROQ_API_KEY on the backend was rejected. Check the key in Render.");
        }
        if (status == 429) {
            lastDetail = model + ": " + detail;
            log.warn("Groq model '{}' rate-limited: {}", model, detail);
            throw new RateLimited();
        }
        if (status != 200) {
            lastDetail = model + ": HTTP " + status + " " + detail;
            log.warn("Groq model '{}' failed: {}", model, lastDetail);
            throw new TryNext();
        }
        String text = read(response.body()).path("choices").path(0).path("message").path("content").asText("").strip();
        if (text.isEmpty()) {
            lastDetail = model + ": empty answer";
            throw new TryNext();
        }
        return text;
    }

    private List<String> availableModels() {
        try {
            HttpResponse<String> response = http.send(HttpRequest.newBuilder()
                            .uri(URI.create(settings.getEndpoint() + "/models"))
                            .timeout(Duration.ofSeconds(15))
                            .header("Authorization", "Bearer " + settings.getApiKey())
                            .GET().build(),
                    HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
            if (response.statusCode() != 200) {
                return PREFERRED;
            }
            Set<String> ids = new LinkedHashSet<>();
            for (JsonNode m : read(response.body()).path("data")) {
                if (m.path("active").asBoolean(true)) {
                    ids.add(m.path("id").asText(""));
                }
            }
            List<String> ordered = new ArrayList<>();
            for (String p : PREFERRED) {
                if (ids.contains(p)) {
                    ordered.add(p);
                }
            }
            for (String id : ids) {
                String lower = id.toLowerCase(Locale.ROOT);
                if (!ordered.contains(id) && !lower.contains("whisper") && !lower.contains("tts")
                        && !lower.contains("guard") && !lower.contains("embed") && !lower.contains("compound")
                        && !lower.contains("playai") && !lower.contains("orpheus")) {
                    ordered.add(id);
                }
            }
            return ordered.size() > 8 ? ordered.subList(0, 8) : ordered;
        } catch (IOException e) {
            return PREFERRED;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return PREFERRED;
        }
    }

    private JsonNode read(String json) {
        try {
            return mapper.readTree(json == null || json.isBlank() ? "{}" : json);
        } catch (IOException e) {
            return mapper.createObjectNode();
        }
    }

    private static String abbreviate(String text) {
        String t = text.replaceAll("\\s+", " ").strip();
        return t.length() > 220 ? t.substring(0, 220) + "…" : t;
    }

    private static final class TryNext extends RuntimeException {
        TryNext() {
            super(null, null, false, false);
        }
    }

    private static final class RateLimited extends RuntimeException {
        RateLimited() {
            super(null, null, false, false);
        }
    }
}
