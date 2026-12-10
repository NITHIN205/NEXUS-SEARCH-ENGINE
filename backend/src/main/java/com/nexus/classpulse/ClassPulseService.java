package com.nexus.classpulse;

import com.nexus.exception.InvalidRequestException;
import com.nexus.service.WordCompletionService;
import com.nexus.vault.Scope;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * Class pulse — federated analytics with local differential privacy. Each browser keeps its own struggle
 * signals and sends only a few topic words, each one replaced by a random candidate word with probability
 * 1 − KEEP (randomized response), with no user or device identifier. The server stores counts per class
 * (by a hash of the class code) and reveals a topic only after MIN_REPORTS reports, with the noise
 * statistically removed from the estimate.
 */
@Service
public class ClassPulseService {

    /** Probability that a browser reports its true topic rather than a random candidate. */
    public static final double KEEP = 0.75;
    public static final int CANDIDATES = 120;
    public static final int MIN_REPORTS = 3;
    private static final int MAX_TOPICS_PER_REPORT = 5;
    private static final Pattern CODE = Pattern.compile("^[A-Za-z0-9 _.-]{3,40}$");
    private static final Pattern TOPIC = Pattern.compile("^[\\p{L}][\\p{L}\\p{N}-]{2,39}$");

    public record Topic(String topic, long reports, double estimatedShare) {
    }

    public record Insights(long reports, List<Topic> topics, double keepProbability, int minReports) {
    }

    private final JdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final WordCompletionService words;
    private final Map<String, Instant> lastReport = new ConcurrentHashMap<>();
    private final Map<String, Object[]> cache = new ConcurrentHashMap<>();

    public ClassPulseService(JdbcTemplate jdbc, TransactionTemplate tx, WordCompletionService words) {
        this.jdbc = jdbc;
        this.tx = tx;
        this.words = words;
    }

    static String hash(String code) {
        try {
            byte[] d = MessageDigest.getInstance("SHA-256").digest(("nexus-class:" + code.strip().toLowerCase(Locale.ROOT)).getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(d);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private static String checkCode(String code) {
        if (code == null || !CODE.matcher(code.strip()).matches()) {
            throw new InvalidRequestException("Class code must be 3-40 letters, digits, spaces, dots, dashes or underscores.");
        }
        return hash(code);
    }

    /** The public word list browsers draw random replacements from (from the public library only). */
    public List<String> candidates() {
        List<List<String>> out = new ArrayList<>();
        Scope.PUBLIC.wrap(() -> out.add(words.topWords(CANDIDATES).stream().map(w -> w.toLowerCase(Locale.ROOT))
                .filter(w -> TOPIC.matcher(w).matches()).distinct().toList())).run();
        return out.get(0);
    }

    public void report(String code, List<String> topics, String ip) {
        String h = checkCode(code);
        Set<String> clean = new LinkedHashSet<>();
        for (String t : topics == null ? List.<String>of() : topics) {
            String w = t == null ? "" : t.strip().toLowerCase(Locale.ROOT);
            if (TOPIC.matcher(w).matches()) clean.add(w);
            if (clean.size() >= MAX_TOPICS_PER_REPORT) break;
        }
        if (clean.isEmpty()) return;
        String limiter = h + "|" + ip;
        Instant prev = lastReport.get(limiter);
        if (prev != null && prev.isAfter(Instant.now().minusSeconds(600))) {
            throw new com.nexus.exception.NexusException(HttpStatus.TOO_MANY_REQUESTS, "TOO_SOON",
                    "This device already shared its signals recently.");
        }
        lastReport.put(limiter, Instant.now());
        if (lastReport.size() > 10_000) lastReport.clear();
        tx.executeWithoutResult(st -> {
            jdbc.update("""
                    INSERT INTO class_pulse_meta (code_hash, reports, slots) VALUES (?, 1, ?)
                    ON CONFLICT (code_hash) DO UPDATE SET reports = class_pulse_meta.reports + 1,
                      slots = class_pulse_meta.slots + EXCLUDED.slots, updated_at = now()""", h, clean.size());
            for (String t : clean) {
                jdbc.update("""
                        INSERT INTO class_pulse_topics (code_hash, topic, reports) VALUES (?, ?, 1)
                        ON CONFLICT (code_hash, topic) DO UPDATE SET reports = class_pulse_topics.reports + 1""", h, t);
            }
        });
        cache.remove(h);
    }

    /** Class-wide struggle topics with the randomized-response noise removed; rare topics stay hidden. */
    public Insights insights(String code) {
        String h = checkCode(code);
        Object[] hit = cache.get(h);
        if (hit != null && ((Instant) hit[0]).isAfter(Instant.now().minusSeconds(60))) return (Insights) hit[1];
        List<long[]> meta = jdbc.query("SELECT reports, slots FROM class_pulse_meta WHERE code_hash = ?",
                (rs, i) -> new long[]{rs.getLong(1), rs.getLong(2)}, h);
        long reports = meta.isEmpty() ? 0 : meta.get(0)[0];
        long slots = meta.isEmpty() ? 0 : meta.get(0)[1];
        List<Topic> topics = new ArrayList<>();
        if (slots > 0) {
            List<Object[]> rows = jdbc.query("SELECT topic, reports FROM class_pulse_topics WHERE code_hash = ? AND reports >= ? ORDER BY reports DESC LIMIT 60",
                    (rs, i) -> new Object[]{rs.getString(1), rs.getLong(2)}, h, MIN_REPORTS);
            for (Object[] r : rows) {
                long c = (Long) r[1];
                double trueCount = estimate(c, slots);
                if (trueCount <= 0.5) continue;
                topics.add(new Topic((String) r[0], c, Math.min(1.0, trueCount / Math.max(1, reports))));
            }
            topics.sort((a, b) -> Double.compare(b.estimatedShare(), a.estimatedShare()));
        }
        Insights out = new Insights(reports, topics.size() > 20 ? topics.subList(0, 20) : topics, KEEP, MIN_REPORTS);
        cache.put(h, new Object[]{Instant.now(), out});
        return out;
    }

    /**
     * Removes the randomized-response noise: each reported slot is the true topic with probability KEEP,
     * otherwise a uniform pick among CANDIDATES words, so E[count] = KEEP·true + (1−KEEP)·slots/CANDIDATES.
     */
    static double estimate(long observed, long slots) {
        return (observed - (1 - KEEP) * slots / CANDIDATES) / KEEP;
    }

    /** Struggle topics of the request's class that the question touches (empty when no class joined). */
    public List<String> matching(String question) {
        String code = ClassContext.code();
        if (code == null || question == null) return List.of();
        try {
            Set<String> q = new java.util.HashSet<>(List.of(question.toLowerCase(Locale.ROOT).split("[^\\p{L}\\p{N}-]+")));
            return insights(code).topics().stream().map(Topic::topic).filter(q::contains).limit(3).toList();
        } catch (RuntimeException e) {
            return List.of();
        }
    }
}
