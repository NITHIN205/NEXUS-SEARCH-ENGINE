package com.nexus.image;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nexus.exception.NexusException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Base64;
import java.util.Deque;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Generates images from a text prompt with Cloudflare Workers AI (FLUX.1 schnell), free for 10,000 neurons a day
 * (roughly 170 images). The account id and API token (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN) stay on the
 * server; the browser only ever talks to NEXUS.
 */
@Service
public class ImageService {

    private static final Logger log = LoggerFactory.getLogger(ImageService.class);
    public static final int MAX_PROMPT = 1000;

    public record Image(byte[] bytes, String contentType) {
    }

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final ObjectMapper mapper;
    private final String accountId;
    private final String token;
    private final String model;
    private final int steps;
    private final int perHour;
    private final Map<String, Deque<Instant>> recent = new ConcurrentHashMap<>();

    public ImageService(ObjectMapper mapper,
                        @Value("${nexus.images.cloudflare-account-id:}") String accountId,
                        @Value("${nexus.images.cloudflare-api-token:}") String token,
                        @Value("${nexus.images.model:@cf/black-forest-labs/flux-1-schnell}") String model,
                        @Value("${nexus.images.steps:4}") int steps,
                        @Value("${nexus.images.per-ip-per-hour:30}") int perHour) {
        this.mapper = mapper;
        this.accountId = accountId.strip();
        this.token = token.strip();
        this.model = model.isBlank() ? "@cf/black-forest-labs/flux-1-schnell" : model.strip();
        this.steps = Math.max(1, Math.min(8, steps));
        this.perHour = perHour;
    }

    public boolean configured() {
        return !accountId.isEmpty() && !token.isEmpty();
    }

    public Image generate(String rawPrompt, long seed, String ip) {
        String prompt = rawPrompt == null ? "" : rawPrompt.strip();
        if (prompt.isEmpty()) throw new NexusException(HttpStatus.BAD_REQUEST, "EMPTY_PROMPT", "Describe the image you want.");
        if (prompt.length() > MAX_PROMPT) prompt = prompt.substring(0, MAX_PROMPT);
        if (!configured()) {
            throw new NexusException(HttpStatus.SERVICE_UNAVAILABLE, "IMAGE_NOT_SET_UP",
                    "Image generation isn't switched on yet. The site owner needs to add the Cloudflare keys on the server.");
        }
        rateLimit(ip);

        String body;
        try {
            // No seed: this model rejects one and already makes a new picture on every call ("New version").
            body = mapper.writeValueAsString(Map.of("prompt", prompt, "steps", steps));
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
        HttpRequest req = HttpRequest.newBuilder(URI.create(
                        "https://api.cloudflare.com/client/v4/accounts/" + accountId + "/ai/run/" + model))
                .timeout(Duration.ofSeconds(90))
                .header("Authorization", "Bearer " + token)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body))
                .build();
        HttpResponse<String> res;
        try {
            res = http.send(req, HttpResponse.BodyHandlers.ofString());
        } catch (Exception e) {
            log.warn("Image generation failed to reach Cloudflare", e);
            throw new NexusException(HttpStatus.BAD_GATEWAY, "IMAGE_SERVICE_DOWN", "The image service could not be reached. Please try again.");
        }

        JsonNode json = null;
        try {
            json = mapper.readTree(res.body());
        } catch (Exception ignored) {
            // not JSON: handled below
        }
        String image = json == null ? "" : json.path("result").path("image").asText("");
        if (res.statusCode() == 200 && !image.isEmpty()) {
            return new Image(Base64.getDecoder().decode(image), "image/jpeg");
        }

        String errors = json == null ? res.body() : json.path("errors").toString();
        log.info("Cloudflare image request returned {}: {}", res.statusCode(),
                errors.length() > 300 ? errors.substring(0, 300) : errors);
        String lower = errors.toLowerCase(Locale.ROOT);
        if (lower.contains("neuron") || lower.contains("allocation") || lower.contains("daily")) {
            throw new NexusException(HttpStatus.SERVICE_UNAVAILABLE, "IMAGE_QUOTA",
                    "Today's free image allowance is used up. Try again tomorrow.");
        }
        if (lower.contains("nsfw") || lower.contains("safety") || lower.contains("inappropriate")) {
            throw new NexusException(HttpStatus.BAD_REQUEST, "IMAGE_BLOCKED",
                    "That description was blocked by the image safety filter. Try describing it differently.");
        }
        throw switch (res.statusCode()) {
            case 401, 403 -> new NexusException(HttpStatus.SERVICE_UNAVAILABLE, "IMAGE_NOT_SET_UP",
                    "The Cloudflare keys on the server were refused. Check CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN.");
            case 429 -> new NexusException(HttpStatus.TOO_MANY_REQUESTS, "IMAGE_BUSY",
                    "The image service is busy. Wait a moment and try again.");
            default -> new NexusException(HttpStatus.BAD_GATEWAY, "IMAGE_FAILED",
                    "The image could not be made. Try again or change the description.");
        };
    }

    private void rateLimit(String ip) {
        Instant now = Instant.now();
        Deque<Instant> times = recent.computeIfAbsent(ip == null ? "?" : ip, k -> new ArrayDeque<>());
        synchronized (times) {
            while (!times.isEmpty() && times.peekFirst().isBefore(now.minus(Duration.ofHours(1)))) times.pollFirst();
            if (times.size() >= perHour) {
                throw new NexusException(HttpStatus.TOO_MANY_REQUESTS, "IMAGE_LIMIT",
                        "You've made a lot of images this hour. Please try again a little later.");
            }
            times.addLast(now);
        }
        if (recent.size() > 5000) recent.entrySet().removeIf(e -> e.getValue().isEmpty());
    }
}
