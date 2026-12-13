package com.nexus.absence;

import com.nexus.indexing.PorterStemmer;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Exhaustive phrase matching used for absence certificates.
 *
 * <p>Unlike ranked search, nothing is skipped here: every word of every document is read. Stop words
 * are kept (so "late fee" must appear as "late fee", not just near each other), and both sides go
 * through the same normalization:
 * <ul>
 *   <li>words split at hyphenated line breaks are joined again ("pen-\nalty" → "penalty");</li>
 *   <li>accents and case are ignored ("Pénalty" = "penalty");</li>
 *   <li>word endings are normalized with the Porter stemmer ("penalties" = "penalty", "terminated" = "terminate");</li>
 *   <li>punctuation and hyphens separate words ("late-fee" = "late fee").</li>
 * </ul>
 */
public final class AbsenceMatcher {

    /** How matching works, written on every certificate so a reader knows exactly what was checked. */
    public static final String METHOD = "Every word of every document was read. Matching ignores case, accents and "
            + "punctuation, joins words split by a hyphen at a line break, and treats word endings as equal "
            + "(penalty = penalties, terminate = terminated). Multi-word variants must appear as consecutive words.";

    private static final Pattern WORD = Pattern.compile("[\\p{L}\\p{N}]+");
    private static final Pattern MARKS = Pattern.compile("\\p{M}+");
    private static final Pattern HYPHEN_BREAK = Pattern.compile("(\\p{L})[-\\u2010\\u2011][ \\t]*\\r?\\n[ \\t]*(\\p{L})");
    private static final PorterStemmer STEMMER = new PorterStemmer();
    private static final int SNIPPET_RADIUS = 90;

    private AbsenceMatcher() {
    }

    /** A document (or page) text, split into normalized word stems with their character offsets. */
    public static final class Analyzed {
        final String text;
        final String[] stems;
        final int[] starts;
        final int[] ends;
        final Map<String, List<Integer>> byFirst = new HashMap<>();

        Analyzed(String text, List<String> stems, List<int[]> spans) {
            this.text = text;
            this.stems = stems.toArray(String[]::new);
            this.starts = new int[spans.size()];
            this.ends = new int[spans.size()];
            for (int i = 0; i < spans.size(); i++) {
                starts[i] = spans.get(i)[0];
                ends[i] = spans.get(i)[1];
                byFirst.computeIfAbsent(this.stems[i], k -> new ArrayList<>()).add(i);
            }
        }

        public int wordCount() {
            return stems.length;
        }
    }

    /** A match: the character range in the analyzed text. */
    public record Hit(int start, int end) {
    }

    /** Removes soft hyphens and joins words split by a hyphen at a line break. */
    static String prepare(String text) {
        if (text == null) return "";
        String t = text.replace("­", "");
        return HYPHEN_BREAK.matcher(t).replaceAll("$1$2");
    }

    static String normalizeWord(String word) {
        String decomposed = Normalizer.normalize(word, Normalizer.Form.NFKD);
        String plain = MARKS.matcher(decomposed).replaceAll("").toLowerCase(Locale.ROOT);
        return STEMMER.stem(plain);
    }

    public static Analyzed analyze(String text) {
        String prepared = prepare(text);
        List<String> stems = new ArrayList<>();
        List<int[]> spans = new ArrayList<>();
        Matcher m = WORD.matcher(prepared);
        while (m.find()) {
            String stem = normalizeWord(m.group());
            if (stem == null || stem.isEmpty()) continue;
            stems.add(stem);
            spans.add(new int[]{m.start(), m.end()});
        }
        return new Analyzed(prepared, stems, spans);
    }

    /** The normalized word stems of a variant, e.g. "Late-Fees" → [late, fee]. */
    public static List<String> stems(String phrase) {
        List<String> out = new ArrayList<>();
        Matcher m = WORD.matcher(prepare(phrase));
        while (m.find()) {
            String stem = normalizeWord(m.group());
            if (stem != null && !stem.isEmpty()) out.add(stem);
        }
        return out;
    }

    /** Identity of a variant for de-duplication: two variants with the same key match exactly the same text. */
    public static String key(String phrase) {
        return String.join(" ", stems(phrase));
    }

    /** First occurrence of the variant's stems as consecutive words, or null. */
    public static Hit find(Analyzed doc, List<String> variantStems) {
        if (variantStems.isEmpty()) return null;
        List<Integer> candidates = doc.byFirst.get(variantStems.get(0));
        if (candidates == null) return null;
        int n = variantStems.size();
        outer:
        for (int i : candidates) {
            if (i + n > doc.stems.length) continue;
            for (int j = 1; j < n; j++) {
                if (!doc.stems[i + j].equals(variantStems.get(j))) continue outer;
            }
            return new Hit(doc.starts[i], doc.ends[i + n - 1]);
        }
        return null;
    }

    /** About a sentence of context around a hit, with the matched words between « and ». */
    public static String snippet(Analyzed doc, Hit hit) {
        String t = doc.text;
        int a = Math.max(0, hit.start() - SNIPPET_RADIUS);
        int b = Math.min(t.length(), hit.end() + SNIPPET_RADIUS);
        while (a > 0 && a < hit.start() && !Character.isWhitespace(t.charAt(a - 1))) a++;
        while (b < t.length() && b > hit.end() && !Character.isWhitespace(t.charAt(b))) b--;
        String before = t.substring(a, hit.start());
        String match = t.substring(hit.start(), hit.end());
        String after = t.substring(hit.end(), b);
        String s = (a > 0 ? "… " : "") + before + "«" + match + "»" + after + (b < t.length() ? " …" : "");
        return s.replaceAll("\\s+", " ").strip();
    }
}
