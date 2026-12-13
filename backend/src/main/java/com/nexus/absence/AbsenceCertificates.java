package com.nexus.absence;

import com.nexus.absence.AbsenceVariants.Variant;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Certificates of absence: proof that a phrase (and every listed way of saying it) appears in none of a
 * fixed set of documents.
 *
 * <ol>
 *   <li><b>Check</b> — every document is read in full; documents that could not be read completely
 *       (still processing, OCR pending, failed extraction, no text, pages without text) make the result
 *       INCONCLUSIVE instead of letting "absent" rest on a partial read.</li>
 *   <li><b>Fingerprint</b> — each document gets two SHA-256 fingerprints (the original file and the exact
 *       text that was searched); all of them are combined into one Merkle root.</li>
 *   <li><b>Sign</b> — the payload (phrase, variants, matching rules, document fingerprints, Merkle root,
 *       time) is signed with the server's Ed25519 key.</li>
 *   <li><b>Verify</b> — anyone can check the signature; NEXUS also re-fingerprints the documents, so an
 *       edited, removed or newly added document is detected.</li>
 * </ol>
 *
 * Pure Java (no Spring), so it can be tested on its own.
 */
public final class AbsenceCertificates {

    public static final String FORMAT = "nexus-absence-certificate/1";
    public static final String PAYLOAD_FORMAT = "nexus-absence/1";
    public static final String ALGORITHM = "Ed25519";
    private static final int MAX_MATCHES = 200;
    private static final int MATCHES_PER_DOCUMENT = 5;
    private static final DateTimeFormatter HUMAN_TIME = DateTimeFormatter.ofPattern("d MMM yyyy 'at' HH:mm 'UTC'", Locale.ENGLISH)
            .withZone(ZoneOffset.UTC);

    private AbsenceCertificates() {
    }

    // ================================================================== models

    /** A document as stored now: the text that will be searched and what is known about how it was read. */
    public record SourceDocument(long id, String title, String fileSha256, String status, String fileType,
                                 String text, List<String> pages, String pdfStatus, int ocrPending) {
        public SourceDocument {
            text = text == null ? "" : text;
            pages = pages == null ? List.of() : pages;
        }
    }

    public record Match(long documentId, String title, String variant, String snippet, Integer page) {
    }

    public record Problem(long documentId, String title, String reason) {
    }

    public record CheckedDocument(long id, String title, String fileSha256, String textSha256, long characters,
                                  int pages, int blankPages) {
    }

    /** ABSENT (certificate can be issued), FOUND or INCONCLUSIVE. */
    public record CheckResult(String status, String message, List<Variant> variants, List<Match> matches,
                              List<Problem> problems, List<CheckedDocument> documents, int blankPagesAccepted) {
    }

    /** A signed certificate: {@code json} is the exact text to store, download and verify. */
    public record Signed(String id, String json, Map<String, Object> payload, String keyId) {
    }

    public record DocumentState(long id, String title, String state) {
    }

    public record AddedDocument(long id, String title, boolean mentions, String variant, String snippet) {
    }

    public record Verification(String verdict, String message, boolean signatureValid, boolean consistent,
                               boolean issuedHere, boolean sameLibrary, boolean reproduced, String keyId,
                               int unchanged, int changed, int missing, List<DocumentState> problems,
                               List<AddedDocument> added, Map<String, Object> payload) {
    }

    // ================================================================== check

    public static CheckResult check(List<SourceDocument> docs, List<Variant> variants, boolean acceptBlankPages) {
        if (variants == null || variants.isEmpty()) {
            throw new IllegalArgumentException("Give at least one word or phrase to check.");
        }
        List<List<String>> stems = variants.stream().map(v -> AbsenceMatcher.stems(v.text())).toList();
        List<SourceDocument> sorted = new ArrayList<>(docs);
        sorted.sort(Comparator.comparingLong(SourceDocument::id));

        List<Match> matches = new ArrayList<>();
        List<Problem> problems = new ArrayList<>();
        List<CheckedDocument> checked = new ArrayList<>();
        int blankAccepted = 0;

        for (SourceDocument d : sorted) {
            String coverage = coverageProblem(d);
            if (coverage != null) problems.add(new Problem(d.id(), d.title(), coverage));

            int blankPages = 0;
            Integer firstBlank = null;
            List<Match> docMatches = new ArrayList<>();
            for (int p = 0; p < d.pages().size(); p++) {
                AbsenceMatcher.Analyzed page = AbsenceMatcher.analyze(d.pages().get(p));
                if (page.wordCount() == 0) {
                    blankPages++;
                    if (firstBlank == null) firstBlank = p + 1;
                    continue;
                }
                collect(page, d, p + 1, variants, stems, docMatches);
            }
            if (docMatches.isEmpty()) {
                collect(AbsenceMatcher.analyze(d.text()), d, null, variants, stems, docMatches);
            }
            if (blankPages > 0) {
                if (acceptBlankPages) {
                    blankAccepted += blankPages;
                } else if (coverage == null) {
                    problems.add(new Problem(d.id(), d.title(), blankPages + (blankPages == 1 ? " page has" : " pages have")
                            + " no readable text (first: page " + firstBlank + "). It may be a blank page or an image NEXUS "
                            + "could not read. Accept blank pages to certify anyway; the count is written on the certificate."));
                }
            }
            for (Match m : docMatches) {
                if (matches.size() < MAX_MATCHES) matches.add(m);
            }
            String searched = searchedText(d);
            checked.add(new CheckedDocument(d.id(), d.title(), d.fileSha256(), sha256(searched), searched.length(),
                    d.pages().size(), blankPages));
        }

        String status;
        String message;
        if (!matches.isEmpty()) {
            status = "FOUND";
            long docsWithHits = matches.stream().map(Match::documentId).distinct().count();
            message = "Found in " + docsWithHits + " of " + sorted.size() + (sorted.size() == 1 ? " document" : " documents")
                    + ", so absence cannot be certified.";
        } else if (sorted.isEmpty()) {
            status = "INCONCLUSIVE";
            message = "There are no documents in this library, so there is nothing to certify.";
        } else if (!problems.isEmpty()) {
            status = "INCONCLUSIVE";
            message = "No match in the text NEXUS could read, but " + problems.size()
                    + (problems.size() == 1 ? " document was" : " documents were")
                    + " not read completely. A certificate is only issued when every document was read in full.";
        } else {
            status = "ABSENT";
            message = "None of the " + variants.size() + (variants.size() == 1 ? " variant" : " variants") + " appears in any of the "
                    + sorted.size() + (sorted.size() == 1 ? " document." : " documents.");
        }
        return new CheckResult(status, message, variants, matches, problems, checked, blankAccepted);
    }

    private static void collect(AbsenceMatcher.Analyzed text, SourceDocument d, Integer page, List<Variant> variants,
                                List<List<String>> stems, List<Match> out) {
        for (int i = 0; i < variants.size() && out.size() < MATCHES_PER_DOCUMENT; i++) {
            String variantText = variants.get(i).text();
            if (out.stream().anyMatch(m -> m.variant().equals(variantText))) continue;
            AbsenceMatcher.Hit hit = AbsenceMatcher.find(text, stems.get(i));
            if (hit != null) {
                out.add(new Match(d.id(), d.title(), variantText, AbsenceMatcher.snippet(text, hit), page));
            }
        }
    }

    /** Why a document cannot count as completely read, or null when it can. */
    static String coverageProblem(SourceDocument d) {
        String status = d.status() == null ? "" : d.status();
        switch (status) {
            case "INDEXED" -> {
            }
            case "FAILED" -> {
                return "Text extraction failed, so its content could not be read.";
            }
            case "PENDING", "INDEXING" -> {
                return "Still being processed. Try again in a minute.";
            }
            default -> {
                return "Not indexed (status " + status + ").";
            }
        }
        if ("OCR_PENDING".equals(d.pdfStatus())) {
            return "OCR is still reading " + (d.ocrPending() > 0 ? d.ocrPending() + " scanned page" + (d.ocrPending() == 1 ? "" : "s")
                    : "scanned pages") + ". Try again when it has finished.";
        }
        if ("FAILED".equals(d.pdfStatus())) {
            return "Its pages could not be extracted, so scanned pages may not have been read.";
        }
        if (AbsenceMatcher.analyze(searchedText(d)).wordCount() == 0) {
            return "No readable text (an empty file, or a scan NEXUS could not read).";
        }
        return null;
    }

    /** Exactly the text that is searched and fingerprinted: the extracted text, then each page. */
    static String searchedText(SourceDocument d) {
        if (d.pages().isEmpty()) return d.text();
        StringBuilder sb = new StringBuilder(d.text());
        for (int i = 0; i < d.pages().size(); i++) {
            sb.append("\n\f[page ").append(i + 1).append("]\n").append(d.pages().get(i));
        }
        return sb.toString();
    }

    // ================================================================== sign

    public static Signed sign(CheckResult result, String phrase, String library, KeyPair keys, Instant issuedAt, String id) {
        if (!"ABSENT".equals(result.status())) {
            throw new IllegalStateException("A certificate can only be issued when the result is ABSENT.");
        }
        Instant at = issuedAt.truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        String root = merkleRoot(result.documents());
        int n = result.documents().size();

        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("format", PAYLOAD_FORMAT);
        payload.put("id", id);
        payload.put("issuedAt", at.toString());
        payload.put("library", library);
        payload.put("phrase", phrase);
        List<Object> vs = new ArrayList<>();
        for (Variant v : result.variants()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("text", v.text());
            m.put("source", v.source());
            vs.add(m);
        }
        payload.put("variants", vs);
        payload.put("matching", AbsenceMatcher.METHOD);
        payload.put("result", "ABSENT");
        payload.put("documentCount", n);
        payload.put("blankPagesAccepted", result.blankPagesAccepted());
        payload.put("merkleRoot", root);
        List<Object> ds = new ArrayList<>();
        for (CheckedDocument d : result.documents()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", d.id());
            m.put("title", d.title());
            m.put("fileSha256", d.fileSha256());
            m.put("textSha256", d.textSha256());
            m.put("characters", d.characters());
            m.put("pages", d.pages());
            m.put("blankPages", d.blankPages());
            ds.add(m);
        }
        payload.put("documents", ds);
        payload.put("statement", "On " + HUMAN_TIME.format(at) + ", NEXUS read all " + n + (n == 1 ? " document" : " documents")
                + " listed in this certificate (fingerprint " + root.substring(0, 16) + "…) and searched them for "
                + result.variants().size() + (result.variants().size() == 1 ? " variant" : " variants") + " of \"" + phrase
                + "\". None of them was found."
                + (result.blankPagesAccepted() > 0 ? " " + result.blankPagesAccepted() + " page(s) with no text were accepted as blank." : ""));

        String payloadText = AbsenceJson.write(payload);
        String signature;
        try {
            Signature s = Signature.getInstance(ALGORITHM);
            s.initSign(keys.getPrivate());
            s.update(payloadText.getBytes(StandardCharsets.UTF_8));
            signature = Base64.getEncoder().encodeToString(s.sign());
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Could not sign the certificate: " + e.getMessage(), e);
        }
        String keyId = keyId(keys.getPublic());
        Map<String, Object> cert = new LinkedHashMap<>();
        cert.put("format", FORMAT);
        cert.put("id", id);
        cert.put("algorithm", ALGORITHM);
        cert.put("keyId", keyId);
        cert.put("publicKey", toPem(keys.getPublic()));
        cert.put("payload", payloadText);
        cert.put("signature", signature);
        return new Signed(id, AbsenceJson.write(cert), payload, keyId);
    }

    // ================================================================== verify

    /**
     * Verifies a certificate against the documents as they are now.
     *
     * @param current     documents of the library the caller is working in
     * @param serverKey   this server's public key (a certificate signed by any other key is not trusted)
     * @param library     the caller's library ("public" or "workspace:ID")
     */
    @SuppressWarnings("unchecked")
    public static Verification verify(String certificateJson, List<SourceDocument> current, PublicKey serverKey, String library) {
        Map<String, Object> cert;
        try {
            cert = AbsenceJson.parseObject(certificateJson);
        } catch (IllegalArgumentException e) {
            throw new IllegalArgumentException("This is not a NEXUS certificate (the JSON could not be read: " + e.getMessage() + ")");
        }
        if (!FORMAT.equals(cert.get("format"))) {
            throw new IllegalArgumentException("This is not a NEXUS certificate of absence (missing \"format\": \"" + FORMAT + "\").");
        }
        String payloadText = AbsenceJson.str(cert, "payload");
        String signature = AbsenceJson.str(cert, "signature");
        String pem = AbsenceJson.str(cert, "publicKey");
        if (payloadText == null || signature == null || pem == null) {
            throw new IllegalArgumentException("The certificate is incomplete: it needs \"payload\", \"signature\" and \"publicKey\".");
        }

        boolean signatureValid;
        String keyId;
        try {
            PublicKey embedded = publicFromPem(pem);
            keyId = keyId(embedded);
            Signature s = Signature.getInstance(ALGORITHM);
            s.initVerify(embedded);
            s.update(payloadText.getBytes(StandardCharsets.UTF_8));
            signatureValid = s.verify(Base64.getDecoder().decode(signature.strip()));
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            signatureValid = false;
            keyId = "unreadable";
        }
        boolean issuedHere = keyId.equals(keyId(serverKey));

        Map<String, Object> payload;
        try {
            payload = AbsenceJson.parseObject(payloadText);
        } catch (IllegalArgumentException e) {
            return new Verification("INVALID", "The signed part of the certificate is damaged and cannot be read.", false, false,
                    issuedHere, false, false, keyId, 0, 0, 0, List.of(), List.of(), Map.of());
        }

        // The listed fingerprints must produce the Merkle root that was signed.
        List<CheckedDocument> listed = new ArrayList<>();
        boolean consistent;
        try {
            for (Object o : AbsenceJson.list(payload, "documents")) {
                Map<String, Object> m = (Map<String, Object>) o;
                listed.add(new CheckedDocument(AbsenceJson.num(m, "id"), AbsenceJson.str(m, "title"), AbsenceJson.str(m, "fileSha256"),
                        AbsenceJson.str(m, "textSha256"), AbsenceJson.num(m, "characters"), (int) AbsenceJson.num(m, "pages"),
                        (int) AbsenceJson.num(m, "blankPages")));
            }
            consistent = merkleRoot(listed).equals(AbsenceJson.str(payload, "merkleRoot"))
                    && AbsenceJson.num(payload, "documentCount") == listed.size()
                    && PAYLOAD_FORMAT.equals(payload.get("format"))
                    && "ABSENT".equals(payload.get("result"));
        } catch (RuntimeException e) {
            consistent = false;
        }

        if (!signatureValid || !consistent) {
            return new Verification("INVALID", !signatureValid
                    ? "The signature does not match the certificate. It was changed after signing, or it was never signed by this key."
                    : "The certificate's document list does not match its signed fingerprint.",
                    signatureValid, consistent, issuedHere, false, false, keyId, 0, 0, 0, List.of(), List.of(), payload);
        }

        boolean sameLibrary = library.equals(AbsenceJson.str(payload, "library"));
        if (!issuedHere) {
            return new Verification("UNKNOWN_SIGNER", "The signature is mathematically valid, but it was made with a key this NEXUS "
                    + "server does not hold (key " + keyId + "). Anyone can create a key, so this cannot be trusted as a certificate "
                    + "from this NEXUS.", true, true, false, sameLibrary, false, keyId, 0, 0, 0, List.of(), List.of(), payload);
        }
        if (!sameLibrary) {
            return new Verification("OTHER_LIBRARY", "Genuine NEXUS certificate, issued for a different library ("
                    + AbsenceJson.str(payload, "library") + "). Switch to that library to compare its documents.",
                    true, true, true, false, false, keyId, 0, 0, 0, List.of(), List.of(), payload);
        }

        // Compare every listed document with what is stored now.
        Map<Long, SourceDocument> byId = new HashMap<>();
        for (SourceDocument d : current) byId.put(d.id(), d);
        List<Variant> variants = new ArrayList<>();
        for (Object o : AbsenceJson.list(payload, "variants")) {
            Map<String, Object> m = (Map<String, Object>) o;
            variants.add(new Variant(AbsenceJson.str(m, "text"), AbsenceJson.str(m, "source")));
        }
        List<List<String>> stems = variants.stream().map(v -> AbsenceMatcher.stems(v.text())).toList();

        int unchanged = 0;
        int changed = 0;
        int missing = 0;
        boolean reproduced = true;
        List<DocumentState> states = new ArrayList<>();
        Set<Long> listedIds = new HashSet<>();
        for (CheckedDocument c : listed) {
            listedIds.add(c.id());
            SourceDocument now = byId.get(c.id());
            if (now == null) {
                missing++;
                states.add(new DocumentState(c.id(), c.title(), "MISSING"));
                continue;
            }
            String text = searchedText(now);
            boolean same = java.util.Objects.equals(now.fileSha256(), c.fileSha256()) && sha256(text).equals(c.textSha256());
            if (!same) {
                changed++;
                states.add(new DocumentState(c.id(), c.title(), "CHANGED"));
                continue;
            }
            unchanged++;
            // Same text, same rules: the search must come out the same way again.
            List<Match> again = new ArrayList<>();
            for (String page : now.pages()) collect(AbsenceMatcher.analyze(page), now, null, variants, stems, again);
            collect(AbsenceMatcher.analyze(now.text()), now, null, variants, stems, again);
            if (!again.isEmpty()) {
                reproduced = false;
                states.add(new DocumentState(c.id(), c.title(), "NOT_REPRODUCED"));
            }
        }

        List<AddedDocument> added = new ArrayList<>();
        for (SourceDocument d : current) {
            if (listedIds.contains(d.id())) continue;
            List<Match> found = new ArrayList<>();
            for (String page : d.pages()) {
                if (found.isEmpty()) collect(AbsenceMatcher.analyze(page), d, null, variants, stems, found);
            }
            if (found.isEmpty()) collect(AbsenceMatcher.analyze(d.text()), d, null, variants, stems, found);
            Match first = found.isEmpty() ? null : found.get(0);
            added.add(new AddedDocument(d.id(), d.title(), first != null, first == null ? null : first.variant(),
                    first == null ? null : first.snippet()));
        }
        added.sort(Comparator.comparing(AddedDocument::mentions).reversed().thenComparingLong(AddedDocument::id));

        String verdict;
        String message;
        int total = listed.size();
        if (changed + missing > 0) {
            verdict = "TAMPERED";
            message = (changed > 0 ? changed + (changed == 1 ? " document was" : " documents were") + " changed" : "")
                    + (changed > 0 && missing > 0 ? " and " : "")
                    + (missing > 0 ? missing + (missing == 1 ? " document was" : " documents were") + " removed" : "")
                    + " after this certificate was issued. It no longer describes the documents as they are now.";
        } else if (!reproduced) {
            verdict = "TAMPERED";
            message = "The documents are unchanged, but searching them again finds a variant. Do not rely on this certificate.";
        } else if (!added.isEmpty()) {
            long mentioning = added.stream().filter(AddedDocument::mentions).count();
            verdict = "OUTDATED";
            message = "Genuine and still true for the " + total + (total == 1 ? " document" : " documents") + " it covers, but "
                    + added.size() + (added.size() == 1 ? " document was" : " documents were") + " added to the library since then"
                    + (mentioning > 0 ? ", and " + mentioning + " of them " + (mentioning == 1 ? "mentions" : "mention") + " a variant." : ". They are not covered.");
        } else {
            verdict = "VALID";
            message = "Genuine and unchanged. All " + total + (total == 1 ? " document is" : " documents are")
                    + " exactly as they were when the certificate was issued, and searching them again still finds nothing.";
        }
        return new Verification(verdict, message, true, true, true, true, reproduced, keyId, unchanged, changed, missing,
                states, added.size() > 50 ? added.subList(0, 50) : added, payload);
    }

    // ================================================================== crypto helpers

    public static String merkleRoot(List<CheckedDocument> documents) {
        List<CheckedDocument> sorted = new ArrayList<>(documents);
        sorted.sort(Comparator.comparingLong(CheckedDocument::id));
        List<String> level = new ArrayList<>();
        for (CheckedDocument d : sorted) {
            level.add(sha256("leaf|" + d.id() + "|" + d.fileSha256() + "|" + d.textSha256()));
        }
        if (level.isEmpty()) return sha256("empty");
        while (level.size() > 1) {
            List<String> next = new ArrayList<>();
            for (int i = 0; i < level.size(); i += 2) {
                String left = level.get(i);
                String right = i + 1 < level.size() ? level.get(i + 1) : left;
                next.add(sha256("node|" + left + "|" + right));
            }
            level = next;
        }
        return level.get(0);
    }

    public static String sha256(String text) {
        return sha256(text.getBytes(StandardCharsets.UTF_8));
    }

    public static String sha256(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 is not available", e);
        }
    }

    public static KeyPair generateKeyPair() {
        try {
            return KeyPairGenerator.getInstance(ALGORITHM).generateKeyPair();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Ed25519 is not available in this Java runtime", e);
        }
    }

    /** Short, stable identifier of a public key: the first 16 hex characters of its SHA-256. */
    public static String keyId(PublicKey key) {
        return sha256(key.getEncoded()).substring(0, 16);
    }

    public static String toPem(PublicKey key) {
        String b64 = Base64.getMimeEncoder(64, "\n".getBytes(StandardCharsets.US_ASCII)).encodeToString(key.getEncoded());
        return "-----BEGIN PUBLIC KEY-----\n" + b64 + "\n-----END PUBLIC KEY-----\n";
    }

    public static PublicKey publicFromPem(String pem) throws GeneralSecurityException {
        String b64 = pem.replaceAll("-----(BEGIN|END) PUBLIC KEY-----", "").replaceAll("\\s+", "");
        return KeyFactory.getInstance(ALGORITHM).generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(b64)));
    }

    public static KeyPair keyPairFromEncoded(String publicB64, String privateB64) throws GeneralSecurityException {
        KeyFactory f = KeyFactory.getInstance(ALGORITHM);
        PublicKey pub = f.generatePublic(new X509EncodedKeySpec(Base64.getDecoder().decode(publicB64)));
        PrivateKey priv = f.generatePrivate(new PKCS8EncodedKeySpec(Base64.getDecoder().decode(privateB64)));
        return new KeyPair(pub, priv);
    }
}
