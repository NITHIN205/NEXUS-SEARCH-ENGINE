package com.nexus.web;

import org.springframework.stereotype.Component;

import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.URI;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Locale;
import java.util.Optional;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Fetches public web pages for the answer engine. Only http(s) on standard ports, only public internet
 * addresses (never the server itself, private networks or cloud metadata), redirects re-checked, size and
 * time limited.
 */
@Component
public class SafeFetcher {

    public static final String BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
    private static final Pattern CHARSET = Pattern.compile("charset=([\\w.-]+)", Pattern.CASE_INSENSITIVE);

    public record Page(String url, String contentType, String body) {
    }

    private final HttpClient http = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(5))
            .followRedirects(HttpClient.Redirect.NEVER)
            .build();

    public Optional<Page> get(String url, int maxBytes, int timeoutMs) {
        String current = url;
        for (int hop = 0; hop < 4; hop++) {
            URI uri;
            try {
                uri = URI.create(current);
            } catch (IllegalArgumentException e) {
                return Optional.empty();
            }
            if (!allowed(uri)) return Optional.empty();
            HttpResponse<InputStream> res;
            try {
                res = http.send(HttpRequest.newBuilder(uri)
                        .timeout(Duration.ofMillis(timeoutMs))
                        .header("User-Agent", BROWSER_UA)
                        .header("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5")
                        .header("Accept-Language", "en-US,en;q=0.8")
                        .GET().build(), HttpResponse.BodyHandlers.ofInputStream());
            } catch (IOException e) {
                return Optional.empty();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return Optional.empty();
            }
            int status = res.statusCode();
            if (status >= 300 && status < 400) {
                closeQuietly(res.body());
                Optional<String> loc = res.headers().firstValue("location");
                if (loc.isEmpty()) return Optional.empty();
                current = uri.resolve(loc.get().strip()).toString();
                continue;
            }
            if (status != 200) {
                closeQuietly(res.body());
                return Optional.empty();
            }
            String type = res.headers().firstValue("content-type").orElse("text/html").toLowerCase(Locale.ROOT);
            if (!(type.contains("html") || type.contains("xml") || type.contains("text/plain") || type.contains("json"))) {
                closeQuietly(res.body());
                return Optional.empty();
            }
            try (InputStream in = res.body()) {
                byte[] bytes = in.readNBytes(maxBytes);
                Charset cs = StandardCharsets.UTF_8;
                Matcher m = CHARSET.matcher(type);
                if (m.find()) {
                    try {
                        cs = Charset.forName(m.group(1));
                    } catch (RuntimeException ignored) {
                        // keep UTF-8
                    }
                }
                return Optional.of(new Page(current, type, new String(bytes, cs)));
            } catch (IOException e) {
                return Optional.empty();
            }
        }
        return Optional.empty();
    }

    /** Public http(s) URL on a standard port whose host resolves only to public addresses. */
    public static boolean allowed(URI uri) {
        String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) return false;
        if (uri.getPort() != -1 && uri.getPort() != 80 && uri.getPort() != 443) return false;
        String host = uri.getHost();
        if (host == null || host.isBlank() || uri.getUserInfo() != null) return false;
        String h = host.toLowerCase(Locale.ROOT);
        if (h.equals("localhost") || h.endsWith(".localhost") || h.endsWith(".internal") || h.endsWith(".local")) return false;
        try {
            InetAddress[] all = InetAddress.getAllByName(host);
            if (all.length == 0) return false;
            for (InetAddress a : all) {
                if (!isPublic(a)) return false;
            }
            return true;
        } catch (UnknownHostException e) {
            return false;
        }
    }

    static boolean isPublic(InetAddress a) {
        if (a.isAnyLocalAddress() || a.isLoopbackAddress() || a.isLinkLocalAddress() || a.isSiteLocalAddress()
                || a.isMulticastAddress()) return false;
        byte[] b = a.getAddress();
        if (a instanceof Inet4Address) {
            int b0 = b[0] & 0xff, b1 = b[1] & 0xff;
            if (b0 == 0 || b0 == 10 || b0 == 127 || b0 >= 224) return false;
            if (b0 == 100 && b1 >= 64 && b1 <= 127) return false; // carrier-grade NAT
            if (b0 == 169 && b1 == 254) return false;              // cloud metadata
            if (b0 == 192 && b1 == 0 && (b[2] & 0xff) == 0) return false;
            if (b0 == 198 && (b1 == 18 || b1 == 19)) return false;
            return true;
        }
        if (a instanceof Inet6Address) {
            int b0 = b[0] & 0xff;
            if ((b0 & 0xfe) == 0xfc) return false; // unique local fc00::/7
            boolean mapped = true;                  // ::ffff:a.b.c.d
            for (int i = 0; i < 10; i++) if (b[i] != 0) mapped = false;
            if (mapped && (b[10] & 0xff) == 0xff && (b[11] & 0xff) == 0xff) {
                try {
                    return isPublic(InetAddress.getByAddress(new byte[]{b[12], b[13], b[14], b[15]}));
                } catch (UnknownHostException e) {
                    return false;
                }
            }
            return true;
        }
        return false;
    }

    private static void closeQuietly(InputStream in) {
        try {
            in.close();
        } catch (IOException ignored) {
            // nothing to do
        }
    }
}
