package com.nexus.image;

import com.nexus.exception.NexusException;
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
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Generates images from a text prompt with Pollinations (https://pollinations.ai).
 * The secret key (POLLINATIONS_API_KEY, an "sk_" key from enter.pollinations.ai) stays on the server; the browser only
 * ever talks to NEXUS. Without a key it tries Pollinations' older no-key address, which may be slow or refused.
 */
@Service
public class ImageService {

    private static final Logger log = LoggerFactory.getLogger(ImageService.class);
    public static final int MAX_PROMPT = 500;

    public record Image(byte[] bytes, String contentType) {
    }

    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .followRedirects(HttpClient.Redirect.NORMAL)
            .build();
    private final String apiKey;
    private final String model;
    private final int perHour;
    private final Map<String, Deque<Instant>> recent = new ConcurrentHashMap<>();

    public ImageService(@Value("${nexus.images.pollinations-key:}") String apiKey,
                        @Value("${nexus.images.model:}") String model,
                        @Value("${nexus.images.per-ip-per-hour:30}") int perHour) {
        this.apiKey = apiKey.strip();
        this.model = model.strip();
        this.perHour = perHour;
    }

    public boolean hasKey() {
        return !apiKey.isEmpty();
    }

    public Image generate(String rawPrompt, int width, int height, long seed, String ip) {
        String prompt = rawPrompt == null ? "" : rawPrompt.strip();
        if (prompt.isEmpty()) throw new NexusException(HttpStatus.BAD_REQUEST, "EMPTY_PROMPT", "Describe the image you want.");
        if (prompt.length() > MAX_PROMPT) prompt = prompt.substring(0, MAX_PROMPT);
        int w = clamp(width), h = clamp(height);
        rateLimit(ip);

        if (hasKey()) {
            try {
                return fetch(prompt, w, h, seed, true);
            } catch (NexusException e) {
                // A refused key (no balance, wrong key) should not stop images: fall back to the no-key service.
                if (!"IMAGE_QUOTA".equals(e.getError()) && !"IMAGE_NOT_SET_UP".equals(e.getError())) throw e;
                log.info("Pollinations key refused ({}); trying the no-key service", e.getError());
            }
        }
        return fetch(prompt, w, h, seed, false);
    }

    private Image fetch(String prompt, int w, int h, long seed, boolean withKey) {
        String path = URLEncoder.encode(prompt, StandardCharsets.UTF_8).replace("+", "%20");
        String common = "width=" + w + "&height=" + h + "&seed=" + seed + "&nologo=true&safe=true";
        String url = withKey
                ? "https://gen.pollinations.ai/image/" + path + "?" + common
                  + (model.isEmpty() ? "" : "&model=" + URLEncoder.encode(model, StandardCharsets.UTF_8))
                : "https://image.pollinations.ai/prompt/" + path + "?" + common;

        HttpRequest.Builder req = HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofSeconds(90))
                .header("User-Agent", "NEXUS-Search").GET();
        if (withKey) req.header("Authorization", "Bearer " + apiKey);
        HttpResponse<byte[]> res;
        try {
            res = http.send(req.build(), HttpResponse.BodyHandlers.ofByteArray());
        } catch (Exception e) {
            log.warn("Image generation failed to reach Pollinations", e);
            throw new NexusException(HttpStatus.BAD_GATEWAY, "IMAGE_SERVICE_DOWN", "The image service could not be reached. Please try again.");
        }
        String type = res.headers().firstValue("Content-Type").orElse("");
        if (res.statusCode() == 200 && type.startsWith("image/") && res.body().length > 0) {
            return new Image(res.body(), type.split(";")[0]);
        }
        log.info("Pollinations returned {} ({}) for an image request", res.statusCode(), type);
        throw switch (res.statusCode()) {
            case 401, 403 -> new NexusException(HttpStatus.SERVICE_UNAVAILABLE, "IMAGE_NOT_SET_UP", withKey
                    ? "The image service key was refused. Check POLLINATIONS_API_KEY on the server."
                    : "The free image service is not available right now. Please try again later.");
            case 402 -> new NexusException(HttpStatus.SERVICE_UNAVAILABLE, "IMAGE_QUOTA",
                    "Today's free image allowance is used up. Try again tomorrow.");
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

    private static int clamp(int v) {
        return Math.max(256, Math.min(1536, v <= 0 ? 1024 : v));
    }
}
