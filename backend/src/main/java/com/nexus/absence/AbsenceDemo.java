package com.nexus.absence;

import com.nexus.absence.AbsenceCertificates.CheckResult;
import com.nexus.absence.AbsenceCertificates.Signed;
import com.nexus.absence.AbsenceCertificates.SourceDocument;
import com.nexus.absence.AbsenceCertificates.Verification;
import com.nexus.absence.AbsenceVariants.Variant;

import java.security.KeyPair;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * A self-running demonstration of certificates of absence. Everything happens in memory on three sample
 * documents: nothing is read from or written to the user's library or the database. Every step is the
 * real check, signature and verification, so the demo shows exactly what the feature does.
 */
public final class AbsenceDemo {

    public static final String PHRASE = "penalty clause";

    private AbsenceDemo() {
    }

    private static SourceDocument doc(long id, String title, String text) {
        return new SourceDocument(id, title, AbsenceCertificates.sha256("demo-file|" + title + "|" + text), "INDEXED",
                "TXT", text, List.of(), null, 0);
    }

    static List<SourceDocument> library() {
        List<SourceDocument> docs = new ArrayList<>();
        docs.add(doc(-1, "Lease agreement", "The tenant pays rent of Rs 15,000 on the first day of each month. The landlord keeps "
                + "the security deposit until the keys are returned."));
        docs.add(doc(-2, "Service contract", "Either party may end this contract with thirty days written notice. Payment is due "
                + "within fifteen days of the invoice."));
        docs.add(doc(-3, "College handbook", "Students must attend at least 75 percent of lectures. Library books are returned "
                + "within two weeks."));
        return docs;
    }

    static SourceDocument addedDocument() {
        return doc(-4, "Loan policy (added later)", "Instalments are paid on the 5th of every month. Late fees of Rs 500 are "
                + "charged when an instalment is paid after the due date.");
    }

    /** Runs the whole story and returns one entry per step, in order. */
    public static Map<String, Object> run(KeyPair keys) {
        String library = "demo";
        List<Variant> variants = AbsenceVariants.suggest(PHRASE);
        List<SourceDocument> docs = library();
        List<Map<String, Object>> steps = new ArrayList<>();

        steps.add(step("documents", "info", "3 documents", "We start with 3 documents. None of them mentions a penalty.",
                Map.of("documents", docs.stream().map(d -> Map.of("title", d.title(), "text", d.text())).toList())));

        steps.add(step("variants", "info", "Every way of saying it", "NEXUS doesn't only look for \"" + PHRASE + "\". It checks "
                        + variants.size() + " ways a document could say it.",
                Map.of("variants", variants.stream().map(Variant::text).toList())));

        CheckResult r = AbsenceCertificates.check(docs, variants, false);
        Signed s = AbsenceCertificates.sign(r, PHRASE, library, keys, Instant.now(), "demo-" + UUID.randomUUID().toString().substring(0, 8));
        steps.add(step("certificate", "ok", "Proof issued", "NEXUS read every word of all 3 documents and found nothing, so it "
                + "issues a signed certificate: \"" + PHRASE + "\" is not in these documents.", Map.of("statement", s.payload().get("statement"),
                "id", s.id(), "fingerprint", s.payload().get("merkleRoot"))));

        Verification valid = AbsenceCertificates.verify(s.json(), docs, keys.getPublic(), library);
        steps.add(verifyStep("Check the proof", "Anyone can check the certificate. Nothing changed, so it is valid.", valid));

        List<SourceDocument> grown = new ArrayList<>(docs);
        grown.add(addedDocument());
        Verification outdated = AbsenceCertificates.verify(s.json(), grown, keys.getPublic(), library);
        steps.add(verifyStep("Cheat 1: someone adds a document", "A new document that mentions late fees is added. NEXUS notices "
                + "it and warns that the proof no longer covers everything.", outdated));

        String forged = s.json().replace(PHRASE, "salary clause");
        Verification invalid = AbsenceCertificates.verify(forged, docs, keys.getPublic(), library);
        steps.add(verifyStep("Cheat 2: someone edits the certificate", "Someone changes \"" + PHRASE + "\" to \"salary clause\" in the "
                + "certificate. The seal breaks, so it is rejected.", invalid));

        List<SourceDocument> fewer = new ArrayList<>(docs);
        fewer.remove(0);
        Verification tampered = AbsenceCertificates.verify(s.json(), fewer, keys.getPublic(), library);
        steps.add(verifyStep("Cheat 3: someone deletes a document", "The lease agreement is quietly deleted. NEXUS catches it: "
                + "the proof no longer matches the documents.", tampered));

        CheckResult found = AbsenceCertificates.check(grown, variants, false);
        AbsenceCertificates.Match m = found.matches().isEmpty() ? null : found.matches().get(0);
        Map<String, Object> foundData = new LinkedHashMap<>();
        foundData.put("status", found.status());
        if (m != null) {
            foundData.put("title", m.title());
            foundData.put("variant", m.variant());
            foundData.put("snippet", m.snippet());
        }
        steps.add(step("found", "bad", "No fake proofs", "With the loan policy in the library, NEXUS refuses to issue a proof. "
                + "A normal search for \"" + PHRASE + "\" would find nothing, but NEXUS finds \"" + (m == null ? "late fee" : m.variant())
                + "\".", foundData));

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("phrase", PHRASE);
        out.put("steps", steps);
        return out;
    }

    private static Map<String, Object> verifyStep(String title, String caption, Verification v) {
        Map<String, Object> data = new LinkedHashMap<>();
        data.put("verdict", v.verdict());
        data.put("message", v.message());
        data.put("removed", v.problems().stream().filter(p -> "MISSING".equals(p.state())).map(AbsenceCertificates.DocumentState::title).toList());
        data.put("added", v.added().stream().map(a -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("title", a.title());
            m.put("variant", a.variant());
            m.put("snippet", a.snippet());
            return m;
        }).toList());
        String tone = switch (v.verdict()) {
            case "VALID" -> "ok";
            case "OUTDATED" -> "warn";
            default -> "bad";
        };
        return step("verify", tone, title, caption, data);
    }

    private static Map<String, Object> step(String kind, String tone, String title, String caption, Map<String, ?> data) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("kind", kind);
        m.put("tone", tone);
        m.put("title", title);
        m.put("caption", caption);
        m.put("data", data);
        return m;
    }
}
