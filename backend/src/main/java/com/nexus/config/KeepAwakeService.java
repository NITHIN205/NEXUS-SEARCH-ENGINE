package com.nexus.config;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.annotation.Scheduled;

/**
 * Keeps the backend from sleeping on Render's free plan, which spins a service down after
 * 15 minutes without inbound traffic.
 *
 * Every 5 minutes the service calls its own public URL. The request goes out through
 * Render's router and back in, so it counts as inbound traffic and the idle timer resets.
 * The URL comes from RENDER_EXTERNAL_URL, which Render sets automatically; it can be
 * overridden with NEXUS_KEEP_AWAKE_URL. When neither is set (local runs, tests) this does nothing.
 */
@Configuration
@EnableScheduling
public class KeepAwakeService {

    private static final Logger log = LoggerFactory.getLogger(KeepAwakeService.class);

    private final String baseUrl;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();

    public KeepAwakeService(
            @Value("${NEXUS_KEEP_AWAKE_URL:${RENDER_EXTERNAL_URL:}}") String baseUrl) {
        this.baseUrl = baseUrl == null ? "" : baseUrl.trim().replaceAll("/+$", "");
        if (!this.baseUrl.isEmpty()) {
            log.info("Keep-awake ping enabled for {}", this.baseUrl);
        }
    }

    @Scheduled(initialDelay = 60_000, fixedRate = 300_000)
    public void ping() {
        if (baseUrl.isEmpty()) {
            return;
        }
        try {
            HttpRequest request = HttpRequest.newBuilder(URI.create(baseUrl + "/api/health"))
                    .timeout(Duration.ofSeconds(30))
                    .header("User-Agent", "nexus-keep-awake")
                    .GET()
                    .build();
            HttpResponse<Void> response = http.send(request, HttpResponse.BodyHandlers.discarding());
            log.debug("Keep-awake ping: HTTP {}", response.statusCode());
        } catch (Exception e) {
            log.warn("Keep-awake ping failed: {}", e.toString());
        }
    }
}
