package com.nexus.absence;

import com.nexus.absence.AbsenceCertificates.CheckResult;
import com.nexus.absence.AbsenceCertificates.Signed;
import com.nexus.absence.AbsenceCertificates.SourceDocument;
import com.nexus.absence.AbsenceCertificates.Verification;
import com.nexus.absence.AbsenceVariants.Variant;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.security.KeyPair;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

class AbsenceCertificatesTest {

    private static final KeyPair KEYS = AbsenceCertificates.generateKeyPair();
    private static final Instant NOW = Instant.parse("2026-12-13T08:14:05.123Z");

    private static SourceDocument doc(long id, String title, String text) {
        return new SourceDocument(id, title, AbsenceCertificates.sha256("file-" + id + text), "INDEXED", "TXT", text, List.of(), null, 0);
    }

    private static List<SourceDocument> library() {
        List<SourceDocument> docs = new ArrayList<>();
        docs.add(doc(1, "Lease agreement", "The tenant shall pay rent on the first day of each month. The landlord keeps the "
                + "security deposit until the keys are returned."));
        docs.add(doc(2, "Service contract", "Either party may end the contract with thirty days written notice. Payment is "
                + "due within fifteen days of the invoice."));
        docs.add(doc(3, "College handbook", "Students must attend lectures. Library books are returned within two weeks."));
        return docs;
    }

    private static List<Variant> penaltyVariants() {
        return AbsenceVariants.suggest("penalty clause");
    }

    @Test
    @DisplayName("Variants: phrase first, its core word, synonyms, and no duplicates after normalization")
    void suggestsVariants() {
        List<Variant> v = AbsenceVariants.suggest("Penalty Clause");
        assertEquals("penalty clause", v.get(0).text());
        assertEquals("phrase", v.get(0).source());
        List<String> texts = v.stream().map(Variant::text).toList();
        assertTrue(texts.contains("penalty"), texts.toString());
        assertTrue(texts.contains("fine"), texts.toString());
        assertTrue(texts.contains("late fee"), texts.toString());
        assertTrue(texts.contains("damages"), texts.toString());
        // "liquidated damages" and "fine clause" add nothing: "damages" and "fine" already cover them.
        assertFalse(texts.contains("liquidated damages"), texts.toString());
        assertFalse(texts.contains("fine clause") || texts.contains("fineclause"), texts.toString());
        assertTrue(texts.contains("latefee"), "joined spelling: " + texts);
        long distinctKeys = texts.stream().map(AbsenceMatcher::key).distinct().count();
        assertEquals((long) texts.size(), distinctKeys);
        assertTrue(texts.size() <= AbsenceVariants.MAX_VARIANTS);
    }

    @Test
    @DisplayName("Variants: British/American spellings are added")
    void spellingVariants() {
        List<String> texts = AbsenceVariants.suggest("licence fee").stream().map(Variant::text).toList();
        assertTrue(texts.contains("license fee"), texts.toString());
    }

    @Test
    @DisplayName("Matching ignores case, accents, plurals and hyphenated line breaks, but needs consecutive words")
    void matching() {
        AbsenceMatcher.Analyzed a = AbsenceMatcher.analyze("Late-Fees apply. A PÉNALTIES list. The pen-\nalty is due. late and fee");
        assertNotNull(AbsenceMatcher.find(a, AbsenceMatcher.stems("late fee")));
        assertNotNull(AbsenceMatcher.find(a, AbsenceMatcher.stems("penalty")));
        AbsenceMatcher.Analyzed b = AbsenceMatcher.analyze("The fee for late submission is waived.");
        assertTrue(AbsenceMatcher.find(b, AbsenceMatcher.stems("late fee")) == null, "words not consecutive must not match");
        AbsenceMatcher.Analyzed c = AbsenceMatcher.analyze("Our pen-\nalty rules");
        AbsenceMatcher.Hit hit = AbsenceMatcher.find(c, AbsenceMatcher.stems("penalty"));
        assertNotNull(hit);
        assertTrue(AbsenceMatcher.snippet(c, hit).contains("«penalty»"), AbsenceMatcher.snippet(c, hit));
    }

    @Test
    @DisplayName("Absent everywhere: ABSENT, and the certificate verifies as VALID")
    void issuesAndVerifies() {
        CheckResult r = AbsenceCertificates.check(library(), penaltyVariants(), false);
        assertEquals("ABSENT", r.status(), r.message());
        assertEquals(3, r.documents().size());
        Signed s = AbsenceCertificates.sign(r, "penalty clause", "public", KEYS, NOW, "test-1");
        assertTrue(s.json().contains("\"format\":\"" + AbsenceCertificates.FORMAT + "\""));
        assertEquals("2026-12-13T08:14:05Z", s.payload().get("issuedAt"));

        Verification v = AbsenceCertificates.verify(s.json(), library(), KEYS.getPublic(), "public");
        assertEquals("VALID", v.verdict(), v.message());
        assertEquals(3, v.unchanged());
        assertTrue(v.signatureValid());
        assertTrue(v.issuedHere());
    }

    @Test
    @DisplayName("Found: a synonym in one document blocks the certificate and is reported with a snippet")
    void foundBlocksCertificate() {
        List<SourceDocument> docs = library();
        docs.add(doc(4, "Loan terms", "A late payment charge of 2% per month applies to overdue amounts."));
        CheckResult r = AbsenceCertificates.check(docs, penaltyVariants(), false);
        assertEquals("FOUND", r.status());
        assertEquals(4L, r.matches().get(0).documentId());
        assertTrue(r.matches().get(0).snippet().contains("«late payment charge»"), r.matches().get(0).snippet());
        assertThrows(IllegalStateException.class, () -> AbsenceCertificates.sign(r, "penalty clause", "public", KEYS, NOW, "x"));
    }

    @Test
    @DisplayName("Coverage check: unreadable or unfinished documents make the result INCONCLUSIVE")
    void coverage() {
        List<SourceDocument> docs = library();
        docs.add(new SourceDocument(5, "Scanned PDF", "abc", "INDEXED", "PDF", "", List.of("", ""), "OCR_PENDING", 2));
        docs.add(new SourceDocument(6, "Broken file", "def", "FAILED", "DOCX", "", List.of(), null, 0));
        docs.add(new SourceDocument(7, "Empty file", "ghi", "INDEXED", "TXT", "  ", List.of(), null, 0));
        CheckResult r = AbsenceCertificates.check(docs, penaltyVariants(), false);
        assertEquals("INCONCLUSIVE", r.status());
        assertEquals(3, r.problems().size());
        assertTrue(r.problems().get(0).reason().contains("OCR"), r.problems().get(0).reason());
    }

    @Test
    @DisplayName("Blank pages: inconclusive unless accepted, then counted on the certificate")
    void blankPages() {
        List<SourceDocument> docs = library();
        docs.add(new SourceDocument(8, "Report", "jkl", "INDEXED", "PDF", "Annual report text.",
                List.of("Annual report text.", "   "), "DONE", 0));
        assertEquals("INCONCLUSIVE", AbsenceCertificates.check(docs, penaltyVariants(), false).status());
        CheckResult accepted = AbsenceCertificates.check(docs, penaltyVariants(), true);
        assertEquals("ABSENT", accepted.status());
        assertEquals(1, accepted.blankPagesAccepted());
        Signed s = AbsenceCertificates.sign(accepted, "penalty clause", "public", KEYS, NOW, "test-2");
        assertEquals(1, ((Number) s.payload().get("blankPagesAccepted")).intValue());
        assertTrue(s.payload().get("statement").toString().contains("accepted as blank"));
    }

    @Test
    @DisplayName("Verification: an edited document makes the certificate TAMPERED")
    void editedDocument() {
        Signed s = AbsenceCertificates.sign(AbsenceCertificates.check(library(), penaltyVariants(), false),
                "penalty clause", "public", KEYS, NOW, "test-3");
        List<SourceDocument> now = library();
        SourceDocument old = now.get(1);
        now.set(1, new SourceDocument(old.id(), old.title(), old.fileSha256(), "INDEXED", "TXT",
                old.text() + " A penalty of Rs 500 applies.", List.of(), null, 0));
        Verification v = AbsenceCertificates.verify(s.json(), now, KEYS.getPublic(), "public");
        assertEquals("TAMPERED", v.verdict());
        assertEquals(1, v.changed());
        assertEquals("CHANGED", v.problems().get(0).state());
    }

    @Test
    @DisplayName("Verification: a removed document makes it TAMPERED; an added one makes it OUTDATED and is checked")
    void removedAndAdded() {
        Signed s = AbsenceCertificates.sign(AbsenceCertificates.check(library(), penaltyVariants(), false),
                "penalty clause", "public", KEYS, NOW, "test-4");
        List<SourceDocument> fewer = library();
        fewer.remove(2);
        Verification removed = AbsenceCertificates.verify(s.json(), fewer, KEYS.getPublic(), "public");
        assertEquals("TAMPERED", removed.verdict());
        assertEquals(1, removed.missing());

        List<SourceDocument> more = library();
        more.add(doc(9, "New policy", "Late fees are charged after the due date."));
        Verification grown = AbsenceCertificates.verify(s.json(), more, KEYS.getPublic(), "public");
        assertEquals("OUTDATED", grown.verdict(), grown.message());
        assertTrue(grown.added().get(0).mentions());
        assertTrue(grown.message().contains("mentions a variant"), grown.message());
    }

    @Test
    @DisplayName("Verification: changing any signed byte breaks the signature; another key is UNKNOWN_SIGNER")
    void forgery() {
        Signed s = AbsenceCertificates.sign(AbsenceCertificates.check(library(), penaltyVariants(), false),
                "penalty clause", "public", KEYS, NOW, "test-5");
        String forged = s.json().replace("penalty clause", "salary clause");
        assertEquals("INVALID", AbsenceCertificates.verify(forged, library(), KEYS.getPublic(), "public").verdict());

        KeyPair other = AbsenceCertificates.generateKeyPair();
        Signed foreign = AbsenceCertificates.sign(AbsenceCertificates.check(library(), penaltyVariants(), false),
                "penalty clause", "public", other, NOW, "test-6");
        Verification v = AbsenceCertificates.verify(foreign.json(), library(), KEYS.getPublic(), "public");
        assertEquals("UNKNOWN_SIGNER", v.verdict());
        assertTrue(v.signatureValid());
        assertFalse(v.issuedHere());

        assertEquals("OTHER_LIBRARY", AbsenceCertificates.verify(s.json(), library(), KEYS.getPublic(), "workspace:7").verdict());
        assertThrows(IllegalArgumentException.class, () -> AbsenceCertificates.verify("{\"hello\":1}", library(), KEYS.getPublic(), "public"));
    }

    @Test
    @DisplayName("JSON: canonical writer round-trips through the parser")
    @SuppressWarnings("unchecked")
    void json() {
        String text = AbsenceJson.write(Map.of("a", List.of("x\"y", 1L, 2.5, true), "b", "line\nbreak  "));
        Map<String, Object> back = AbsenceJson.parseObject(text);
        assertEquals("line\nbreak  ", back.get("b"));
        List<Object> a = (List<Object>) back.get("a");
        assertEquals("x\"y", a.get(0));
        assertEquals(1L, a.get(1));
        assertEquals(text, AbsenceJson.write(back)); // same bytes when written again
    }

    @Test
    @DisplayName("Demo: every step shows the expected real result")
    @SuppressWarnings("unchecked")
    void demo() {
        Map<String, Object> run = AbsenceDemo.run(KEYS);
        List<Map<String, Object>> steps = (List<Map<String, Object>>) run.get("steps");
        assertEquals(8, steps.size());
        List<String> verdicts = steps.stream().filter(s -> "verify".equals(s.get("kind")))
                .map(s -> ((Map<String, Object>) s.get("data")).get("verdict").toString()).toList();
        assertEquals(List.of("VALID", "OUTDATED", "INVALID", "TAMPERED"), verdicts);
        Map<String, Object> found = (Map<String, Object>) steps.get(7).get("data");
        assertEquals("FOUND", found.get("status"));
        assertTrue(found.get("snippet").toString().contains("«Late fees»"), found.toString());
    }

    @Test
    @DisplayName("Merkle root depends on every document fingerprint")
    void merkle() {
        CheckResult r = AbsenceCertificates.check(library(), penaltyVariants(), false);
        String root = AbsenceCertificates.merkleRoot(r.documents());
        List<AbsenceCertificates.CheckedDocument> changed = new ArrayList<>(r.documents());
        AbsenceCertificates.CheckedDocument d = changed.get(2);
        changed.set(2, new AbsenceCertificates.CheckedDocument(d.id(), d.title(), d.fileSha256(), "0" + d.textSha256().substring(1),
                d.characters(), d.pages(), d.blankPages()));
        assertFalse(root.equals(AbsenceCertificates.merkleRoot(changed)));
        assertEquals(64, root.length());
    }
}
