package com.nexus.absence;

import com.nexus.absence.AbsenceCertificates.CheckResult;
import com.nexus.absence.AbsenceCertificates.Match;
import com.nexus.absence.AbsenceCertificates.Problem;
import com.nexus.absence.AbsenceCertificates.Signed;
import com.nexus.absence.AbsenceCertificates.SourceDocument;
import com.nexus.absence.AbsenceCertificates.Verification;
import com.nexus.absence.AbsenceVariants.Variant;
import com.nexus.ai.SemanticExpander;
import com.nexus.exception.InvalidRequestException;
import com.nexus.exception.NexusException;
import com.nexus.vault.AuditService;
import com.nexus.vault.Scope;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Certificates of absence for the caller's current library (public, or a private workspace). */
@Service
public class AbsenceService {

    public record VariantsResponse(String phrase, List<Variant> variants, boolean aiUsed, String note) {
    }

    public record CertificateView(String id, String json, Map<String, Object> payload, String keyId) {
    }

    public record CheckResponse(String status, String message, String phrase, List<Variant> variants, List<Match> matches,
                                List<Problem> problems, int documentsChecked, int blankPagesAccepted,
                                CertificateView certificate) {
    }

    public record CertificateSummary(String id, String phrase, Instant issuedAt, int documentCount, int variantCount,
                                     String merkleRoot) {
    }

    public record PublicKeyView(String algorithm, String keyId, String publicKey) {
    }

    private static final int MAX_PHRASE = 120;

    private final JdbcTemplate jdbc;
    private final AbsenceKeyStore keyStore;
    private final SemanticExpander expander;
    private final AuditService audit;

    public AbsenceService(JdbcTemplate jdbc, AbsenceKeyStore keyStore, SemanticExpander expander, AuditService audit) {
        this.jdbc = jdbc;
        this.keyStore = keyStore;
        this.expander = expander;
        this.audit = audit;
    }

    // ------------------------------------------------------------------ variants

    public VariantsResponse variants(String phrase, boolean withAi) {
        String p = requirePhrase(phrase);
        List<Variant> list = new ArrayList<>(AbsenceVariants.suggest(p));
        boolean aiUsed = false;
        String note = null;
        if (withAi) {
            SemanticExpander.Expansion e = expander.aiExpand(p);
            if ("ai".equals(e.method()) && !e.terms().isEmpty()) {
                for (String t : e.terms()) list.add(new Variant(t, "ai"));
                aiUsed = true;
            } else {
                note = Scope.current().privateMode()
                        ? "Private mode is on, so no AI service was asked. The built-in suggestions are shown."
                        : "AI suggestions are not available right now. The built-in suggestions are shown.";
            }
        }
        return new VariantsResponse(p, AbsenceVariants.normalize(list), aiUsed, note);
    }

    // ------------------------------------------------------------------ check & certify

    public CheckResponse certify(String phrase, List<Variant> requested, boolean acceptBlankPages) {
        String p = requirePhrase(phrase);
        List<Variant> variants = requested == null || requested.isEmpty() ? AbsenceVariants.suggest(p) : AbsenceVariants.normalize(requested);
        if (variants.isEmpty()) throw new InvalidRequestException("Give at least one word or phrase to check.");
        if (variants.size() > AbsenceVariants.MAX_VARIANTS) {
            throw new InvalidRequestException("Use at most " + AbsenceVariants.MAX_VARIANTS + " variants.");
        }
        Scope scope = Scope.current();
        CheckResult r = AbsenceCertificates.check(loadDocuments(scope), variants, acceptBlankPages);
        CertificateView view = null;
        if ("ABSENT".equals(r.status())) {
            Signed s = AbsenceCertificates.sign(r, p, library(scope), keyStore.keys(), Instant.now(), UUID.randomUUID().toString());
            jdbc.update("""
                            INSERT INTO absence_certificates (id, workspace_id, phrase, document_count, variant_count, merkle_root, key_id, certificate, issued_at)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    s.id(), scope.workspaceId(), p, r.documents().size(), variants.size(), s.payload().get("merkleRoot"),
                    s.keyId(), s.json(), java.sql.Timestamp.from(Instant.parse(s.payload().get("issuedAt").toString())));
            audit.record("ABSENCE_CERTIFICATE", null, "\"" + p + "\" absent from " + r.documents().size() + " documents (" + s.id() + ")");
            view = new CertificateView(s.id(), s.json(), s.payload(), s.keyId());
        }
        return new CheckResponse(r.status(), r.message(), p, r.variants(), r.matches(), r.problems(), r.documents().size(),
                r.blankPagesAccepted(), view);
    }

    // ------------------------------------------------------------------ issued certificates

    public List<CertificateSummary> list(int limit) {
        Scope scope = Scope.current();
        return jdbc.query("""
                        SELECT id, phrase, issued_at, document_count, variant_count, merkle_root FROM absence_certificates
                        WHERE COALESCE(workspace_id, 0) = ? ORDER BY issued_at DESC LIMIT ?""",
                (rs, i) -> new CertificateSummary(rs.getString(1), rs.getString(2), rs.getTimestamp(3).toInstant(), rs.getInt(4),
                        rs.getInt(5), rs.getString(6)),
                scope.sqlWorkspace(), Math.max(1, Math.min(200, limit)));
    }

    public CertificateView get(String id) {
        String json = certificateJson(id);
        Map<String, Object> cert = AbsenceJson.parseObject(json);
        return new CertificateView(id, json, AbsenceJson.parseObject(AbsenceJson.str(cert, "payload")), AbsenceJson.str(cert, "keyId"));
    }

    private String certificateJson(String id) {
        if (id == null || !id.matches("[0-9a-fA-F-]{36}")) throw notFound(id);
        List<String> rows = jdbc.queryForList("SELECT certificate FROM absence_certificates WHERE id = ? AND COALESCE(workspace_id, 0) = ?",
                String.class, id, Scope.current().sqlWorkspace());
        if (rows.isEmpty()) throw notFound(id);
        return rows.get(0);
    }

    private static NexusException notFound(String id) {
        return new NexusException(HttpStatus.NOT_FOUND, "CERTIFICATE_NOT_FOUND",
                "No certificate with id " + id + " was issued in this library.");
    }

    // ------------------------------------------------------------------ verify

    /** Verifies a pasted/uploaded certificate, or one issued here by its id. */
    public Verification verify(String certificateJson, String id) {
        String json;
        if (certificateJson != null && !certificateJson.isBlank()) {
            if (certificateJson.length() > 20_000_000) throw new InvalidRequestException("This certificate is too large.");
            json = certificateJson.strip();
        } else if (id != null && !id.isBlank()) {
            java.util.regex.Matcher m = java.util.regex.Pattern
                    .compile("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}").matcher(id);
            json = certificateJson(m.find() ? m.group() : id.strip());
        } else {
            throw new InvalidRequestException("Paste a certificate, upload its .json file, or enter its id.");
        }
        Scope scope = Scope.current();
        try {
            return AbsenceCertificates.verify(json, loadDocuments(scope), keyStore.keys().getPublic(), library(scope));
        } catch (IllegalArgumentException e) {
            throw new InvalidRequestException(e.getMessage());
        }
    }

    /** The self-running demo: real checks and signatures on sample documents, all in memory. */
    public Map<String, Object> demo() {
        return AbsenceDemo.run(keyStore.keys());
    }

    public PublicKeyView publicKey() {
        return new PublicKeyView(AbsenceCertificates.ALGORITHM, keyStore.keyId(), AbsenceCertificates.toPem(keyStore.keys().getPublic()));
    }

    // ------------------------------------------------------------------ helpers

    static String library(Scope scope) {
        return scope.workspaceId() == null ? "public" : "workspace:" + scope.workspaceId();
    }

    private static String requirePhrase(String phrase) {
        String p = AbsenceVariants.clean(phrase);
        if (p.isEmpty()) throw new InvalidRequestException("Enter the word or phrase you want to prove is absent.");
        if (phrase.strip().length() > MAX_PHRASE) throw new InvalidRequestException("Keep the phrase under " + MAX_PHRASE + " characters.");
        return p;
    }

    /** Every document of the library with all of its text, including PDF page text (OCR). */
    private List<SourceDocument> loadDocuments(Scope scope) {
        long ws = scope.sqlWorkspace();
        Map<Long, List<String>> pages = new HashMap<>();
        jdbc.query("""
                SELECT p.document_id, p.page_number, p.content FROM document_pages p
                JOIN documents d ON d.id = p.document_id
                WHERE COALESCE(d.workspace_id, 0) = ? ORDER BY p.document_id, p.page_number""", (RowCallbackHandler) rs -> {
            List<String> list = pages.computeIfAbsent(rs.getLong(1), k -> new ArrayList<>());
            int number = rs.getInt(2);
            while (list.size() < number - 1) list.add(""); // a missing page counts as a page without text
            list.add(rs.getString(3) == null ? "" : rs.getString(3));
        }, ws);
        return jdbc.query("""
                        SELECT d.id, d.title, d.checksum, d.status, d.file_type, c.content, p.status, p.ocr_pending, p.page_count
                        FROM documents d
                        LEFT JOIN document_contents c ON c.document_id = d.id
                        LEFT JOIN pdf_processing p ON p.document_id = d.id
                        WHERE COALESCE(d.workspace_id, 0) = ? ORDER BY d.id""",
                (rs, i) -> {
                    long id = rs.getLong(1);
                    List<String> docPages = pages.getOrDefault(id, List.of());
                    int pageCount = rs.getInt(9);
                    if (!docPages.isEmpty() && pageCount > docPages.size()) {
                        docPages = new ArrayList<>(docPages);
                        while (docPages.size() < pageCount) docPages.add("");
                    }
                    return new SourceDocument(id, rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                            rs.getString(6), docPages, rs.getString(7), rs.getInt(8));
                }, ws);
    }
}
