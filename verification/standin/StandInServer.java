import com.nexus.indexing.InvertedIndex;
import com.nexus.indexing.ProcessedDocument;
import com.nexus.indexing.TextProcessor;
import com.nexus.search.Bm25Scorer;
import com.nexus.search.RankingAlgorithm;
import com.nexus.search.ScoredDocument;
import com.nexus.search.SearchEngine;
import com.nexus.search.SearchOutcome;
import com.nexus.search.SnippetGenerator;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * LOCAL VERIFICATION STAND-IN — not part of the delivered project.
 *
 * Spring Boot cannot be downloaded in this offline sandbox, so this tiny JDK HttpServer exposes the
 * same REST contract (same JSON shapes) backed by the REAL engine classes (TextProcessor, InvertedIndex,
 * SearchEngine, Bm25Scorer/TfIdfScorer, SnippetGenerator). Storage is in memory. It exists only so the
 * real React UI can be exercised end-to-end in a browser.
 */
public class StandInServer {

    record Doc(long id, String title, String filename, String type, long size, Instant uploadedAt,
               String content, int tokens, int unique, byte[] bytes, Map<String, String> meta) {}
    record Hist(long id, String query, String algo, int results, double ms, Instant at) {}

    static final TextProcessor tp = new TextProcessor();
    static final InvertedIndex index = new InvertedIndex();
    static final SearchEngine engine = new SearchEngine(index, tp, new Bm25Scorer());
    static final com.nexus.search.ConsistentSearcher consistent = new com.nexus.search.ConsistentSearcher(engine, index);
    static final SnippetGenerator snippets = new SnippetGenerator(tp);
    static final Map<Long, Doc> docs = new LinkedHashMap<>();
    static final List<Hist> history = new ArrayList<>();
    static final AtomicLong ids = new AtomicLong();
    static final AtomicLong hids = new AtomicLong();
    static Instant lastRebuild;

    public static void main(String[] args) throws Exception {
        int apiPort = Integer.parseInt(args[0]);
        Path web = Path.of(args[1]);
        int webPort = Integer.parseInt(args[2]);

        HttpServer api = HttpServer.create(new InetSocketAddress("127.0.0.1", apiPort), 0);
        api.createContext("/", StandInServer::handleApi);
        api.start();

        HttpServer site = HttpServer.create(new InetSocketAddress("127.0.0.1", webPort), 0);
        site.createContext("/", ex -> {
            String p = ex.getRequestURI().getPath();
            Path f = web.resolve(p.equals("/") ? "index.html" : p.substring(1)).normalize();
            if (!f.startsWith(web) || !Files.isRegularFile(f)) f = web.resolve("index.html");
            String ct = f.toString().endsWith(".js") ? "text/javascript" : f.toString().endsWith(".css") ? "text/css"
                    : f.toString().endsWith(".svg") ? "image/svg+xml" : f.toString().endsWith(".map") ? "application/json" : "text/html";
            byte[] b = Files.readAllBytes(f);
            ex.getResponseHeaders().set("Content-Type", ct + "; charset=utf-8");
            ex.sendResponseHeaders(200, b.length);
            try (OutputStream o = ex.getResponseBody()) { o.write(b); }
        });
        site.start();
        System.out.println("stand-in API on :" + apiPort + ", web on :" + webPort);
    }

    static void handleApi(HttpExchange ex) throws IOException {
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
        ex.getResponseHeaders().set("Access-Control-Allow-Headers", "*");
        String method = ex.getRequestMethod();
        String path = ex.getRequestURI().getPath();
        try {
            if (method.equals("OPTIONS")) { send(ex, 204, null); return; }
            if (path.equals("/api/health") && method.equals("GET")) { send(ex, 200, health()); return; }
            if (path.equals("/api/search") && method.equals("POST")) { search(ex); return; }
            if (path.equals("/api/search/history") && method.equals("GET")) {
                String q = ex.getRequestURI().getQuery();
                Matcher lm = Pattern.compile("limit=(\\d+)").matcher(q == null ? "" : q);
                int limit = Math.max(1, Math.min(200, lm.find() ? Integer.parseInt(lm.group(1)) : 50));
                List<Hist> h = new ArrayList<>(history);
                Collections.reverse(h);
                send(ex, 200, arr(h.stream().limit(limit).map(x -> obj("id", x.id, "query", x.query,
                        "algorithm", RankingAlgorithm.valueOf(x.algo).label(), "resultCount", x.results,
                        "executionTimeMs", x.ms, "searchedAt", x.at.toString())).toList()));
                return;
            }
            if (path.equals("/api/documents") && method.equals("GET")) {
                List<Doc> list = new ArrayList<>(docs.values());
                Collections.reverse(list);
                send(ex, 200, arr(list.stream().map(StandInServer::summary).toList()));
                return;
            }
            if (path.equals("/api/documents/upload") && method.equals("POST")) { upload(ex); return; }
            if (path.equals("/api/documents/rebuild-index") && method.equals("POST")) { rebuild(ex); return; }
            if (path.equals("/api/dashboard/stats") && method.equals("GET")) { send(ex, 200, stats()); return; }
            Matcher m = Pattern.compile("/api/documents/(\\d+)(/download)?").matcher(path);
            if (m.matches()) {
                long id = Long.parseLong(m.group(1));
                Doc d = docs.get(id);
                if (d == null) { error(ex, 404, "DOCUMENT_NOT_FOUND", "Document " + id + " does not exist."); return; }
                if (m.group(2) != null) {
                    ex.getResponseHeaders().set("Content-Disposition", "attachment; filename=\"" + d.filename + "\"");
                    ex.sendResponseHeaders(200, d.bytes.length);
                    try (OutputStream o = ex.getResponseBody()) { o.write(d.bytes); }
                    return;
                }
                if (method.equals("GET")) { send(ex, 200, detail(d)); return; }
                if (method.equals("DELETE")) {
                    docs.remove(id);
                    index.removeDocument(id);
                    send(ex, 204, null);
                    return;
                }
            }
            if (path.startsWith("/api/absence/")) { StandInAbsence.handle(ex, method, path); return; }
            if (method.equals("GET") && path.equals("/api/web/search")) { StandInWeb.handle(ex); return; }
            error(ex, 404, "NOT_FOUND", "No endpoint at " + path + ".");
        } catch (Exception e) {
            e.printStackTrace();
            error(ex, 500, "INTERNAL_ERROR", "An unexpected server error occurred.");
        }
    }

    // ---- endpoints ------------------------------------------------------------------------

    static void search(HttpExchange ex) throws IOException {
        String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        String query = jsonString(body, "query");
        String algoRaw = jsonString(body, "algorithm");
        Matcher lm = Pattern.compile("\"limit\"\\s*:\\s*(-?\\d+)").matcher(body);
        int limit = lm.find() ? Integer.parseInt(lm.group(1)) : 10;
        if (query == null || query.isBlank()) { error(ex, 400, "INVALID_REQUEST", "Search query must not be empty."); return; }
        if (limit < 1 || limit > 50) { error(ex, 400, "VALIDATION_FAILED", "Limit must be between 1 and 50."); return; }
        RankingAlgorithm algo;
        try { algo = RankingAlgorithm.fromString(algoRaw); } catch (IllegalArgumentException e) {
            error(ex, 400, "INVALID_REQUEST", "Unsupported algorithm '" + algoRaw + "'. Use BM25 or TF-IDF."); return;
        }
        query = query.strip();
        long t0 = System.nanoTime();
        SearchOutcome out = consistent.search(query, algo, limit,
                cands -> cands.stream().filter(docs::containsKey).collect(java.util.stream.Collectors.toSet())).outcome();
        double rankMs = (System.nanoTime() - t0) / 1e6;
        List<String> results = new ArrayList<>();
        int rank = 1;
        for (ScoredDocument sd : out.results()) {
            Doc d = docs.get(sd.documentId());
            SnippetGenerator.Snippet sn = snippets.generate(d.content, out.queryTerms());
            List<String> matching = sd.matchedTerms().stream().map(t -> sn.surfaceForms().getOrDefault(t, t)).distinct().toList();
            results.add(obj(
                    "rank", rank++, "documentId", d.id, "title", d.title, "snippet", sn.text(),
                    "highlights", arr(sn.highlights().stream().map(h -> obj("start", h.start(), "end", h.end())).toList()),
                    "score", sd.score(), "matchingTerms", arr(matching.stream().map(StandInServer::str).toList()),
                    "fileType", d.type, "fileSize", d.size, "uploadedAt", d.uploadedAt.toString(), "tokenCount", d.tokens,
                    "metadata", metaJson(d.meta)));
        }
        double totalMs = (System.nanoTime() - t0) / 1e6;
        history.add(new Hist(hids.incrementAndGet(), query, algo.name(), out.totalMatches(), totalMs, Instant.now()));
        send(ex, 200, obj("query", query, "algorithm", algo.label(), "totalResults", out.totalMatches(),
                "returnedResults", results.size(), "executionTimeMs", round(totalMs), "rankingTimeMs", round(rankMs),
                "queryTerms", arr(out.queryTerms().stream().map(StandInServer::str).toList()),
                "indexedDocuments", index.documentCount(), "results", arr(results)));
    }

    static void upload(HttpExchange ex) throws IOException {
        String ct = ex.getRequestHeaders().getFirst("Content-Type");
        byte[] body = ex.getRequestBody().readAllBytes();
        Matcher bm = Pattern.compile("boundary=(.+)").matcher(ct == null ? "" : ct);
        if (!bm.find()) { error(ex, 400, "INVALID_UPLOAD", "Expected multipart/form-data."); return; }
        String boundary = "--" + bm.group(1).replace("\"", "");
        String raw = new String(body, StandardCharsets.ISO_8859_1);
        List<String> results = new ArrayList<>();
        int ok = 0, failed = 0;
        String lastError = null; int lastStatus = 0; String lastCode = null;
        for (String part : raw.split(Pattern.quote(boundary))) {
            int headerEnd = part.indexOf("\r\n\r\n");
            if (headerEnd < 0) continue;
            String headers = part.substring(0, headerEnd);
            Matcher fn = Pattern.compile("filename=\"([^\"]*)\"").matcher(headers);
            if (!fn.find()) continue;
            String filename = new String(fn.group(1).getBytes(StandardCharsets.ISO_8859_1), StandardCharsets.UTF_8);
            String content = part.substring(headerEnd + 4);
            if (content.endsWith("\r\n")) content = content.substring(0, content.length() - 2);
            byte[] bytes = content.getBytes(StandardCharsets.ISO_8859_1);
            String ext = filename.contains(".") ? filename.substring(filename.lastIndexOf('.') + 1).toLowerCase() : "";
            try {
                if (bytes.length == 0) throw new UploadError(400, "INVALID_REQUEST", "'" + filename + "' is empty.");
                if (!List.of("txt", "pdf", "docx").contains(ext))
                    throw new UploadError(415, "UNSUPPORTED_DOCUMENT_TYPE", "'" + filename + "' is not a supported format. Supported formats: .txt, .pdf, .docx.");
                String text = extract(ext, bytes, filename);
                ProcessedDocument pd = tp.process(text);
                if (pd.length() == 0) throw new UploadError(422, "DOCUMENT_PROCESSING_FAILED", "No searchable text was found in this document.");
                long id = ids.incrementAndGet();
                String title = Character.toUpperCase(filename.charAt(0)) + filename.substring(1, filename.lastIndexOf('.')).replaceAll("[_\\-]+", " ");
                Map<String, String> meta = new LinkedHashMap<>();
                meta.put("characters", String.valueOf(text.length()));
                meta.put("lines", String.valueOf(text.split("\n", -1).length));
                Doc d = new Doc(id, title, filename, ext.toUpperCase(), bytes.length, Instant.now(), text, pd.length(), pd.uniqueTerms(), bytes, meta);
                docs.put(id, d);
                index.addDocument(id, pd);
                results.add(obj("fileName", filename, "success", true, "document", summary(d), "error", null));
                ok++;
            } catch (UploadError e) {
                failed++;
                lastError = e.getMessage(); lastStatus = e.status; lastCode = e.code;
                results.add(obj("fileName", filename, "success", false, "document", null, "error", e.getMessage()));
            }
        }
        if (ok == 0 && failed == 1) { error(ex, lastStatus, lastCode, lastError); return; }
        send(ex, ok > 0 ? 201 : 422, obj("uploaded", ok, "failed", failed, "results", arr(results)));
    }

    static void rebuild(HttpExchange ex) throws IOException {
        long t0 = System.nanoTime();
        InvertedIndex fresh = new InvertedIndex();
        int n = 0;
        for (Doc d : docs.values()) { fresh.addDocument(d.id, tp.process(d.content)); n++; }
        index.replaceWith(fresh);
        lastRebuild = Instant.now();
        send(ex, 200, obj("documentsIndexed", n, "documentsFailed", 0, "vocabularySize", index.vocabularySize(),
                "totalPostings", index.totalPostings(), "durationMs", (System.nanoTime() - t0) / 1_000_000, "completedAt", lastRebuild.toString()));
    }

    static String health() {
        return obj("status", "UP", "database", "UP", "index", "READY", "indexedDocuments", index.documentCount(),
                "vocabularySize", index.vocabularySize(), "version", "stand-in", "timestamp", Instant.now().toString());
    }

    static String stats() {
        List<String> usage = new ArrayList<>();
        double totalMs = 0;
        for (RankingAlgorithm a : RankingAlgorithm.values()) {
            List<Hist> hs = history.stream().filter(h -> h.algo.equals(a.name())).toList();
            double ms = hs.stream().mapToDouble(Hist::ms).sum();
            totalMs += ms;
            usage.add(obj("algorithm", a.label(), "searches", hs.size(), "averageExecutionTimeMs", hs.isEmpty() ? 0 : ms / hs.size(),
                    "averageResults", hs.isEmpty() ? 0 : hs.stream().mapToInt(Hist::results).average().orElse(0)));
        }
        List<Hist> recent = new ArrayList<>(history);
        Collections.reverse(recent);
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        List<String> days = new ArrayList<>();
        for (int i = 13; i >= 0; i--) {
            LocalDate d = today.minusDays(i);
            long c = history.stream().filter(h -> h.at.atZone(ZoneOffset.UTC).toLocalDate().equals(d)).count();
            days.add(obj("date", d.toString(), "count", c));
        }
        return obj("totalDocuments", docs.size(), "indexedDocuments", docs.size(), "failedDocuments", 0, "pendingDocuments", 0,
                "vocabularySize", index.vocabularySize(), "totalPostings", index.totalPostings(), "totalTokens", index.totalTokens(),
                "averageDocumentLength", Math.round(index.averageDocumentLength() * 10) / 10.0,
                "storageBytes", docs.values().stream().mapToLong(Doc::size).sum(), "totalSearches", history.size(),
                "averageExecutionTimeMs", history.isEmpty() ? 0 : totalMs / history.size(), "indexStatus", "READY",
                "lastIndexedAt", docs.isEmpty() ? null : docs.values().stream().map(Doc::uploadedAt).max(Comparator.naturalOrder()).get().toString(),
                "lastRebuildAt", lastRebuild == null ? null : lastRebuild.toString(),
                "algorithmUsage", arr(usage),
                "recentSearches", arr(recent.stream().limit(12).map(h -> obj("id", h.id, "query", h.query,
                        "algorithm", RankingAlgorithm.valueOf(h.algo).label(), "resultCount", h.results, "executionTimeMs", h.ms,
                        "searchedAt", h.at.toString())).toList()),
                "searchesPerDay", arr(days),
                "topTerms", arr(index.topTerms(12).stream().map(t -> obj("term", t.term(), "documentFrequency", t.documentFrequency(),
                        "totalFrequency", t.totalFrequency())).toList()));
    }

    static String summary(Doc d) {
        return obj("id", d.id, "title", d.title, "originalFilename", d.filename, "fileType", d.type, "contentType", null,
                "fileSize", d.size, "status", "INDEXED", "errorMessage", null, "tokenCount", d.tokens, "uniqueTerms", d.unique,
                "uploadedAt", d.uploadedAt.toString(), "indexedAt", d.uploadedAt.toString());
    }

    static String detail(Doc d) {
        ProcessedDocument pd = tp.process(d.content);
        List<Map.Entry<String, Integer>> top = new ArrayList<>(pd.termFrequencies().entrySet());
        top.sort(Map.Entry.<String, Integer>comparingByValue().reversed().thenComparing(Map.Entry.comparingByKey()));
        String preview = d.content.length() > 3000 ? d.content.substring(0, 3000) + " …" : d.content;
        return obj("document", summary(d), "checksum", "0".repeat(64), "inIndex", index.contains(d.id), "metadata", metaJson(d.meta),
                "topTerms", arr(top.stream().limit(15).map(e -> obj("term", e.getKey(), "frequency", e.getValue())).toList()),
                "contentPreview", preview, "contentLength", d.content.length());
    }

    // ---- extraction (stand-in for Apache Tika) ---------------------------------------------

    static class UploadError extends Exception {
        final int status; final String code;
        UploadError(int status, String code, String msg) { super(msg); this.status = status; this.code = code; }
    }

    static String extract(String ext, byte[] bytes, String name) throws UploadError {
        try {
            switch (ext) {
                case "txt": return new String(bytes, StandardCharsets.UTF_8).strip();
                case "pdf": {
                    if (!new String(bytes, 0, Math.min(5, bytes.length), StandardCharsets.ISO_8859_1).startsWith("%PDF"))
                        throw new UploadError(415, "UNSUPPORTED_DOCUMENT_TYPE", "File '" + name + "' has a .pdf extension but its content is not a PDF.");
                    try (org.apache.pdfbox.pdmodel.PDDocument pdf = org.apache.pdfbox.pdmodel.PDDocument.load(new ByteArrayInputStream(bytes))) {
                        return new org.apache.pdfbox.util.PDFTextStripper().getText(pdf).strip();
                    }
                }
                case "docx": {
                    try (ZipInputStream zip = new ZipInputStream(new ByteArrayInputStream(bytes))) {
                        ZipEntry e;
                        while ((e = zip.getNextEntry()) != null) {
                            if (e.getName().equals("word/document.xml")) {
                                String xml = new String(zip.readAllBytes(), StandardCharsets.UTF_8);
                                return xml.replaceAll("</w:p>", "\n").replaceAll("<[^>]+>", "")
                                        .replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").strip();
                            }
                        }
                    }
                    throw new UploadError(415, "UNSUPPORTED_DOCUMENT_TYPE", "File '" + name + "' is not a valid DOCX document.");
                }
                default: throw new UploadError(415, "UNSUPPORTED_DOCUMENT_TYPE", "Unsupported.");
            }
        } catch (IOException e) {
            throw new UploadError(422, "DOCUMENT_PROCESSING_FAILED", "Could not extract text from '" + name + "': " + e.getMessage());
        }
    }

    // ---- tiny JSON helpers -----------------------------------------------------------------

    static String jsonString(String body, String key) {
        Matcher m = Pattern.compile("\"" + key + "\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"").matcher(body);
        if (!m.find()) return null;
        return m.group(1).replace("\\\"", "\"").replace("\\n", "\n").replace("\\\\", "\\");
    }

    static String str(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"' -> b.append("\\\"");
                case '\\' -> b.append("\\\\");
                case '\n' -> b.append("\\n");
                case '\r' -> b.append("\\r");
                case '\t' -> b.append("\\t");
                default -> { if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c); }
            }
        }
        return b.append('"').toString();
    }

    static String val(Object v) {
        if (v == null) return "null";
        if (v instanceof String s) return s.startsWith(RAW) ? s.substring(1) : str(s);
        if (v instanceof Double d) return Double.isFinite(d) ? d.toString() : "0";
        return v.toString();
    }

    /** Marker prefix for strings that already hold JSON (objects/arrays) and are embedded raw. */
    static final String RAW = "\u0001";

    static String raw(String s) { return s.startsWith(RAW) ? s.substring(1) : s; }

    static String obj(Object... kv) {
        StringBuilder b = new StringBuilder(RAW + "{");
        for (int i = 0; i < kv.length; i += 2) {
            if (i > 0) b.append(',');
            b.append(str((String) kv[i])).append(':').append(val(kv[i + 1]));
        }
        return b.append('}').toString();
    }

    static String arr(List<String> items) { return RAW + "[" + String.join(",", items.stream().map(StandInServer::raw).toList()) + "]"; }

    static String metaJson(Map<String, String> m) {
        List<Object> kv = new ArrayList<>();
        m.forEach((k, v) -> { kv.add(k); kv.add(str(v)); });
        StringBuilder b = new StringBuilder(RAW + "{");
        for (int i = 0; i < kv.size(); i += 2) { if (i > 0) b.append(','); b.append(str((String) kv.get(i))).append(':').append(kv.get(i + 1)); }
        return b.append('}').toString();
    }

    static double round(double ms) { return Math.round(ms * 1000) / 1000.0; }

    static void error(HttpExchange ex, int status, String code, String message) throws IOException {
        send(ex, status, obj("timestamp", Instant.now().toString(), "status", status, "error", code, "message", message,
                "path", ex.getRequestURI().getPath(), "details", RAW + "[]"));
    }

    static void send(HttpExchange ex, int status, String json) throws IOException {
        if (json == null) { ex.sendResponseHeaders(status, -1); ex.close(); return; }
        byte[] b = raw(json).getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json");
        ex.sendResponseHeaders(status, b.length);
        try (OutputStream o = ex.getResponseBody()) { o.write(b); }
    }
}
