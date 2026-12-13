import com.nexus.absence.AbsenceCertificates;
import com.nexus.absence.AbsenceJson;
import com.nexus.absence.AbsenceVariants;
import com.sun.net.httpserver.HttpExchange;

import java.io.IOException;
import java.lang.reflect.RecordComponent;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.time.Instant;
import java.util.*;

/**
 * LOCAL VERIFICATION STAND-IN for /api/absence/* — same JSON contract as AbsenceController, backed by the
 * REAL com.nexus.absence classes, with in-memory storage instead of PostgreSQL.
 */
final class StandInAbsence {

    static final KeyPair KEYS = AbsenceCertificates.generateKeyPair();
    static final Map<String, String> issued = new LinkedHashMap<>();

    static void handle(HttpExchange ex, String method, String path) throws IOException {
        try {
            String body = method.equals("POST") ? new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8) : "";
            Map<String, Object> in = body.isBlank() ? Map.of() : AbsenceJson.parseObject(body);
            switch (method + " " + path) {
                case "POST /api/absence/variants" -> {
                    String phrase = clean(in.get("phrase"));
                    boolean ai = Boolean.TRUE.equals(in.get("ai"));
                    send(ex, 200, Map.of("phrase", phrase, "variants", AbsenceVariants.suggest(phrase), "aiUsed", false,
                            "note", ai ? "AI suggestions are not available right now. The built-in suggestions are shown." : ""));
                }
                case "POST /api/absence/certify" -> {
                    String phrase = clean(in.get("phrase"));
                    List<AbsenceVariants.Variant> vs = new ArrayList<>();
                    if (in.get("variants") instanceof List<?> l) for (Object o : l) {
                        Map<?, ?> m = (Map<?, ?>) o;
                        vs.add(new AbsenceVariants.Variant(String.valueOf(m.get("text")), String.valueOf(m.get("source"))));
                    }
                    List<AbsenceVariants.Variant> variants = vs.isEmpty() ? AbsenceVariants.suggest(phrase) : AbsenceVariants.normalize(vs);
                    AbsenceCertificates.CheckResult r = AbsenceCertificates.check(documents(), variants, Boolean.TRUE.equals(in.get("acceptBlankPages")));
                    Map<String, Object> cert = null;
                    if (r.status().equals("ABSENT")) {
                        AbsenceCertificates.Signed s = AbsenceCertificates.sign(r, phrase, "public", KEYS, Instant.now(), UUID.randomUUID().toString());
                        issued.put(s.id(), s.json());
                        cert = new LinkedHashMap<>(Map.of("id", s.id(), "json", s.json(), "payload", s.payload(), "keyId", s.keyId()));
                    }
                    Map<String, Object> out = new LinkedHashMap<>();
                    out.put("status", r.status()); out.put("message", r.message()); out.put("phrase", phrase);
                    out.put("variants", r.variants()); out.put("matches", r.matches()); out.put("problems", r.problems());
                    out.put("documentsChecked", r.documents().size()); out.put("blankPagesAccepted", r.blankPagesAccepted());
                    out.put("certificate", cert);
                    send(ex, 200, out);
                }
                case "POST /api/absence/verify" -> {
                    String json = in.get("certificate") instanceof String c && !c.isBlank() ? c : issued.get(String.valueOf(in.get("id")));
                    if (json == null) { StandInServer.error(ex, 404, "CERTIFICATE_NOT_FOUND", "No certificate with that id."); return; }
                    send(ex, 200, AbsenceCertificates.verify(json, documents(), KEYS.getPublic(), "public"));
                }
                case "GET /api/absence/certificates" -> {
                    List<Object> list = new ArrayList<>();
                    List<String> ids = new ArrayList<>(issued.keySet());
                    Collections.reverse(ids);
                    for (String id : ids) {
                        Map<String, Object> p = AbsenceJson.parseObject(AbsenceJson.parseObject(issued.get(id)).get("payload").toString());
                        list.add(Map.of("id", id, "phrase", p.get("phrase"), "issuedAt", p.get("issuedAt"), "documentCount", p.get("documentCount"),
                                "variantCount", ((List<?>) p.get("variants")).size(), "merkleRoot", p.get("merkleRoot")));
                    }
                    send(ex, 200, list);
                }
                case "GET /api/absence/demo" -> send(ex, 200, com.nexus.absence.AbsenceDemo.run(KEYS));
                case "GET /api/absence/public-key" -> send(ex, 200, Map.of("algorithm", "Ed25519",
                        "keyId", AbsenceCertificates.keyId(KEYS.getPublic()), "publicKey", AbsenceCertificates.toPem(KEYS.getPublic())));
                default -> {
                    String prefix = "/api/absence/certificates/";
                    if (method.equals("GET") && path.startsWith(prefix) && issued.containsKey(path.substring(prefix.length()))) {
                        String id = path.substring(prefix.length());
                        Map<String, Object> c = AbsenceJson.parseObject(issued.get(id));
                        send(ex, 200, Map.of("id", id, "json", issued.get(id), "payload", AbsenceJson.parseObject(c.get("payload").toString()), "keyId", c.get("keyId")));
                    } else {
                        StandInServer.error(ex, 404, "NOT_FOUND", "No endpoint at " + path + ".");
                    }
                }
            }
        } catch (IllegalArgumentException e) {
            StandInServer.error(ex, 400, "INVALID_REQUEST", e.getMessage());
        }
    }

    static String clean(Object phrase) {
        String p = phrase == null ? "" : phrase.toString().strip().toLowerCase(Locale.ROOT);
        if (p.isEmpty()) throw new IllegalArgumentException("Enter the word or phrase you want to prove is absent.");
        return p;
    }

    static List<AbsenceCertificates.SourceDocument> documents() {
        List<AbsenceCertificates.SourceDocument> out = new ArrayList<>();
        for (StandInServer.Doc d : StandInServer.docs.values()) {
            out.add(new AbsenceCertificates.SourceDocument(d.id(), d.title(), AbsenceCertificates.sha256(d.bytes()), "INDEXED",
                    d.type(), d.content(), List.of(), null, 0));
        }
        return out;
    }

    static void send(HttpExchange ex, int status, Object value) throws IOException {
        StandInServer.send(ex, status, AbsenceJson.write(plain(value)));
    }

    /** Records → maps (component order), recursively, so AbsenceJson can write them. */
    static Object plain(Object v) {
        if (v == null || v instanceof String || v instanceof Number || v instanceof Boolean) return v;
        if (v instanceof Map<?, ?> m) {
            Map<String, Object> out = new LinkedHashMap<>();
            m.forEach((k, x) -> out.put(String.valueOf(k), plain(x)));
            return out;
        }
        if (v instanceof Collection<?> c) return c.stream().map(StandInAbsence::plain).toList();
        if (v.getClass().isRecord()) {
            Map<String, Object> out = new LinkedHashMap<>();
            for (RecordComponent rc : v.getClass().getRecordComponents()) {
                try {
                    out.put(rc.getName(), plain(rc.getAccessor().invoke(v)));
                } catch (ReflectiveOperationException e) {
                    throw new IllegalStateException(e);
                }
            }
            return out;
        }
        return v.toString();
    }
}
