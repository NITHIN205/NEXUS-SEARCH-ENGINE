package com.nexus.ai;

import com.nexus.dto.AnswerSourceDto;
import com.nexus.dto.ClaimDto;
import com.nexus.indexing.TextProcessor;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Evidence meter: for every sentence of an answer, which sources support it. A source supports a
 * sentence when the sentence cites it, or when most of the sentence's meaningful words occur in that
 * source's passage. Strength counts distinct documents, so agreement across documents scores higher.
 */
@Component
public class ClaimAnalyzer {

    private static final Pattern CITATION = Pattern.compile("\\[(\\d{1,2})]");
    private static final Pattern SPLIT = Pattern.compile("(?<=[.!?])(?:\\s*(?:\\[\\d{1,2}])+)?\\s+(?=[\\p{Lu}\\p{N}*(\"“])");

    private final TextProcessor textProcessor;

    public ClaimAnalyzer(TextProcessor textProcessor) {
        this.textProcessor = textProcessor;
    }

    public List<ClaimDto> analyze(String answer, List<AnswerSourceDto> sources) {
        List<ClaimDto> claims = new ArrayList<>();
        if (answer == null || answer.isBlank() || sources.isEmpty()) return claims;
        Map<Integer, Set<String>> sourceTerms = new HashMap<>();
        for (AnswerSourceDto s : sources) {
            sourceTerms.put(s.index(), new HashSet<>(textProcessor.queryTerms(s.passage())));
        }
        for (String line : answer.split("\n")) {
            String l = line.strip();
            if (l.isEmpty() || l.startsWith("#") || l.startsWith("|") || l.matches("^\\*\\*[^*]+\\*\\*:?$")
                    || l.startsWith("**From your documents**")) continue;
            l = l.replaceFirst("^(?:[-*•]|\\d+[.)])\\s+", "");
            for (String sentence : splitSentences(l)) {
                ClaimDto c = claim(sentence, sources, sourceTerms);
                if (c != null) claims.add(c);
                if (claims.size() >= 40) return claims;
            }
        }
        return claims;
    }

    private List<String> splitSentences(String line) {
        List<String> out = new ArrayList<>();
        int start = 0;
        Matcher m = SPLIT.matcher(line);
        while (m.find()) {
            // keep trailing citations with the sentence they follow
            int end = m.start();
            String chunk = line.substring(start, m.end()).strip();
            out.add(chunk);
            start = m.end();
            if (end < 0) break;
        }
        if (start < line.length()) out.add(line.substring(start).strip());
        return out;
    }

    private ClaimDto claim(String sentence, List<AnswerSourceDto> sources, Map<Integer, Set<String>> sourceTerms) {
        Set<Integer> cited = new LinkedHashSet<>();
        Matcher m = CITATION.matcher(sentence);
        while (m.find()) cited.add(Integer.parseInt(m.group(1)));
        String text = CITATION.matcher(sentence).replaceAll("").replaceAll("\\*\\*|`", "").replaceAll("\\s+", " ").strip();
        List<String> terms = textProcessor.queryTerms(text);
        Set<String> distinct = new LinkedHashSet<>(terms);
        if (distinct.size() < 3) return null; // headings, connectors, very short lines

        List<Integer> supporting = new ArrayList<>();
        Set<Long> docs = new HashSet<>();
        Set<String> pages = new HashSet<>();
        for (AnswerSourceDto s : sources) {
            Set<String> st = sourceTerms.getOrDefault(s.index(), Set.of());
            long overlap = distinct.stream().filter(st::contains).count();
            boolean lexical = overlap >= 3 && overlap >= Math.ceil(distinct.size() * 0.5);
            if (cited.contains(s.index()) || lexical) {
                supporting.add(s.index());
                docs.add(s.documentId());
                pages.add(s.documentId() + ":" + (s.page() == null ? "-" : s.page()));
            }
        }
        String strength;
        if (docs.size() >= 3) strength = "STRONG";
        else if (docs.size() == 2) strength = "MODERATE";
        else if (docs.size() == 1) strength = cited.isEmpty() ? "WEAK" : "SINGLE";
        else strength = "UNSUPPORTED";
        String shown = text.length() > 300 ? text.substring(0, 300) + "…" : text;
        return new ClaimDto(shown, List.copyOf(cited), supporting, docs.size(), pages.size(), strength);
    }
}
