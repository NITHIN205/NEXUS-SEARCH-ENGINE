package com.nexus.absence;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Builds the list of ways a document could express the phrase the user wants to prove absent.
 *
 * <p>Works offline and deterministically: the user's phrase, its core word, synonyms from a built-in
 * thesaurus of legal, compliance, HR and education terms, British/American spellings and joined
 * spellings ("late fee" → "latefee"). Plurals and tenses need no variants: the matcher already treats
 * word endings as equal. The user can always remove variants or add their own before certifying.
 */
public final class AbsenceVariants {

    public static final int MAX_VARIANTS = 60;

    /** A variant and where it came from: "phrase", "core", "synonym", "spelling", "ai" or "user". */
    public record Variant(String text, String source) {
    }

    /** Groups of words and phrases that documents use for the same idea. */
    private static final List<List<String>> GROUPS = List.of(
            List.of("penalty", "fine", "late fee", "late payment charge", "late charge", "penal interest",
                    "liquidated damages", "damages", "surcharge", "forfeiture", "forfeit", "penal charges"),
            List.of("termination", "terminate", "cancellation", "cancel", "rescind", "rescission", "revoke",
                    "revocation", "discontinue", "end the agreement"),
            List.of("confidentiality", "confidential", "non-disclosure", "nda", "proprietary information",
                    "trade secret", "secrecy"),
            List.of("refund", "reimbursement", "reimburse", "repayment", "money back", "return of fees"),
            List.of("indemnity", "indemnify", "indemnification", "hold harmless"),
            List.of("liability", "liable", "limitation of liability"),
            List.of("arbitration", "arbitrator", "dispute resolution", "mediation", "conciliation"),
            List.of("jurisdiction", "governing law", "exclusive jurisdiction"),
            List.of("warranty", "guarantee", "guaranty"),
            List.of("deadline", "due date", "last date", "time limit", "cut-off date"),
            List.of("salary", "wages", "remuneration", "stipend", "pay", "compensation", "emoluments"),
            List.of("leave", "holiday", "vacation", "time off"),
            List.of("attendance", "presence", "absenteeism"),
            List.of("fee", "fees", "charges", "tuition", "cost"),
            List.of("discount", "concession", "rebate", "waiver", "fee waiver", "scholarship"),
            List.of("privacy", "personal data", "data protection", "dpdp", "personal information"),
            List.of("renewal", "renew", "extension", "extend"),
            List.of("notice period", "prior notice", "written notice"),
            List.of("dismissal", "dismiss", "removal from service", "termination of employment", "sacked", "fired"),
            List.of("force majeure", "act of god", "unforeseen circumstances"),
            List.of("assignment", "assign", "transfer of rights"),
            List.of("non-compete", "non-competition", "restrictive covenant", "non-solicitation"),
            List.of("gst", "goods and services tax", "tax", "taxes"),
            List.of("interest", "interest rate", "rate of interest"),
            List.of("security deposit", "deposit", "caution money", "advance"),
            List.of("eviction", "evict", "vacate", "possession"),
            List.of("harassment", "misconduct", "posh", "sexual harassment"),
            List.of("plagiarism", "copying", "academic dishonesty", "malpractice", "unfair means"),
            List.of("suspension", "suspend", "debarred", "debarment", "expulsion", "rusticate"),
            List.of("bribe", "kickback", "corruption", "illegal gratification"),
            List.of("audit", "inspection", "audit report"),
            List.of("loan", "credit facility", "borrowing"),
            List.of("insurance", "insurance cover", "policy cover"),
            List.of("overtime", "extra hours", "additional hours")
    );

    /** Words that only label where an idea sits ("penalty clause"); the idea itself is the rest of the phrase. */
    private static final Set<String> GENERIC_TAILS = Set.of("clause", "clauses", "provision", "provisions", "section",
            "sections", "term", "terms", "condition", "conditions", "policy", "policies", "rule", "rules", "article",
            "paragraph", "mention", "mentions", "requirement", "requirements");

    /** British ↔ American spellings, applied word by word in both directions. */
    private static final Map<String, String> SPELLING = new LinkedHashMap<>();

    static {
        String[][] pairs = {
                {"licence", "license"}, {"defence", "defense"}, {"offence", "offense"}, {"judgement", "judgment"},
                {"programme", "program"}, {"centre", "center"}, {"cancelled", "canceled"}, {"cancelling", "canceling"},
                {"fulfil", "fulfill"}, {"enrolment", "enrollment"}, {"enrol", "enroll"}, {"labour", "labor"},
                {"behaviour", "behavior"}, {"favour", "favor"}, {"honour", "honor"}, {"colour", "color"},
                {"organisation", "organization"}, {"authorisation", "authorization"}, {"authorise", "authorize"},
                {"realise", "realize"}, {"recognise", "recognize"}, {"utilise", "utilize"}, {"analyse", "analyze"},
                {"catalogue", "catalog"}, {"ageing", "aging"}, {"cheque", "check"}, {"tonne", "ton"},
                {"acknowledgement", "acknowledgment"}, {"instalment", "installment"}, {"travelling", "traveling"},
                {"modelling", "modeling"}, {"counselling", "counseling"}, {"practise", "practice"},
                {"e-mail", "email"}, {"non-disclosure", "nondisclosure"}, {"cut-off", "cutoff"}
        };
        for (String[] p : pairs) {
            SPELLING.put(p[0], p[1]);
            SPELLING.put(p[1], p[0]);
        }
    }

    private AbsenceVariants() {
    }

    /** Suggested variants for a phrase, the phrase itself first. */
    public static List<Variant> suggest(String phrase) {
        String clean = clean(phrase);
        if (clean.isEmpty()) return List.of();
        Map<String, Variant> out = new LinkedHashMap<>();
        add(out, clean, "phrase");

        List<String> bases = new ArrayList<>();
        bases.add(clean);
        String[] words = clean.split(" ");
        if (words.length > 1 && GENERIC_TAILS.contains(words[words.length - 1])) {
            String core = String.join(" ", java.util.Arrays.copyOf(words, words.length - 1));
            add(out, core, "core");
            bases.add(core);
        }

        for (String base : bases) {
            String baseKey = AbsenceMatcher.key(base);
            for (List<String> group : GROUPS) {
                // The whole phrase is one of the group's expressions: add the others.
                if (group.stream().anyMatch(g -> AbsenceMatcher.key(g).equals(baseKey))) {
                    for (String g : group) add(out, g, "synonym");
                }
            }
            // One word of a longer phrase has synonyms: swap it ("penalty clause" → "fine clause").
            String[] bw = base.split(" ");
            if (bw.length > 1) {
                for (int i = 0; i < bw.length; i++) {
                    String wordKey = AbsenceMatcher.key(bw[i]);
                    if (wordKey.isEmpty()) continue;
                    for (List<String> group : GROUPS) {
                        if (group.stream().noneMatch(g -> AbsenceMatcher.key(g).equals(wordKey))) continue;
                        for (String g : group) {
                            String[] copy = bw.clone();
                            copy[i] = g;
                            add(out, String.join(" ", copy), "synonym");
                        }
                    }
                }
            }
        }

        // Spellings of everything that is still needed.
        List<Variant> kept = withoutRedundant(new ArrayList<>(out.values()));
        out.clear();
        for (Variant v : kept) out.put(AbsenceMatcher.key(v.text()), v);
        for (Variant v : kept) {
            String[] vw = v.text().split(" ");
            for (int i = 0; i < vw.length; i++) {
                String alt = SPELLING.get(vw[i]);
                if (alt == null) continue;
                String[] copy = vw.clone();
                copy[i] = alt;
                add(out, String.join(" ", copy), "spelling");
            }
            List<String> stems = AbsenceMatcher.stems(v.text());
            if (stems.size() == 2) {
                String joined = v.text().replaceAll("[\\s\\-\\u2010\\u2011]+", "");
                if (joined.length() <= 12) add(out, joined, "spelling");
            }
        }
        return withoutRedundant(new ArrayList<>(out.values()));
    }

    /**
     * Drops variants that cannot change the result: if "fine" is absent, "fine clause" is absent too, so
     * a longer variant that contains a shorter one adds nothing. The user's own phrase is always kept.
     */
    static List<Variant> withoutRedundant(List<Variant> variants) {
        List<List<String>> stems = variants.stream().map(v -> AbsenceMatcher.stems(v.text())).toList();
        List<Variant> out = new ArrayList<>();
        for (int i = 0; i < variants.size(); i++) {
            boolean redundant = false;
            if (!"phrase".equals(variants.get(i).source())) {
                for (int j = 0; j < variants.size() && !redundant; j++) {
                    if (i != j && stems.get(j).size() < stems.get(i).size()
                            && java.util.Collections.indexOfSubList(stems.get(i), stems.get(j)) >= 0) {
                        redundant = true;
                    }
                }
            }
            if (!redundant) out.add(variants.get(i));
        }
        return out;
    }

    /**
     * Normalizes a user-edited list: trims, drops empty and duplicate variants (same words after
     * normalization), keeps the given order and caps the length.
     */
    public static List<Variant> normalize(List<Variant> variants) {
        Map<String, Variant> out = new LinkedHashMap<>();
        if (variants != null) {
            for (Variant v : variants) {
                if (v == null || v.text() == null) continue;
                String source = v.source() == null || v.source().isBlank() ? "user" : v.source().strip().toLowerCase(Locale.ROOT);
                if (source.length() > 20) source = source.substring(0, 20);
                add(out, clean(v.text()), source);
            }
        }
        return new ArrayList<>(out.values());
    }

    static String clean(String s) {
        if (s == null) return "";
        String t = s.replaceAll("[\\p{Cntrl}]", " ").replaceAll("[“”\"]", "").replaceAll("\\s+", " ").strip();
        t = t.toLowerCase(Locale.ROOT);
        return t.length() > 120 ? t.substring(0, 120).strip() : t;
    }

    private static void add(Map<String, Variant> out, String text, String source) {
        if (out.size() >= MAX_VARIANTS) return;
        String t = clean(text);
        String key = AbsenceMatcher.key(t);
        if (key.isEmpty() || out.containsKey(key)) return;
        out.put(key, new Variant(t, source));
    }
}
