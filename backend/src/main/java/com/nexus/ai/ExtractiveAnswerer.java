package com.nexus.ai;

import com.nexus.dto.AnswerSourceDto;
import com.nexus.indexing.TextProcessor;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Private mode: builds an answer only from sentences that appear in the user's own documents, with
 * citations, without sending anything to an AI service.
 */
@Component
public class ExtractiveAnswerer {

    private static final Pattern SENTENCE = Pattern.compile("(?<=[.!?])\\s+(?=[\\p{Lu}\\p{N}(\"“])|\\n{2,}");

    private final TextProcessor textProcessor;

    public ExtractiveAnswerer(TextProcessor textProcessor) {
        this.textProcessor = textProcessor;
    }

    private record Candidate(int source, String sentence, double score, int order) {
    }

    /** Returns null when no sentence in the sources matches the question. */
    public String answer(String question, List<AnswerSourceDto> sources, boolean multiDocument) {
        Set<String> wanted = new HashSet<>(textProcessor.queryTerms(question));
        if (wanted.isEmpty()) return null;
        List<Candidate> candidates = new ArrayList<>();
        int order = 0;
        for (AnswerSourceDto s : sources) {
            for (String raw : SENTENCE.split(s.passage())) {
                String sentence = raw.replaceAll("\\s+", " ").strip();
                if (sentence.length() < 25 || sentence.length() > 420) continue;
                Set<String> distinct = new HashSet<>();
                int hits = 0;
                for (TextProcessor.Token t : textProcessor.analyze(sentence)) {
                    if (wanted.contains(t.term())) {
                        distinct.add(t.term());
                        hits++;
                    }
                }
                if (distinct.isEmpty()) continue;
                double score = distinct.size() * 10.0 + Math.min(hits, 8) + (sentence.endsWith(".") ? 1 : 0);
                candidates.add(new Candidate(s.index(), sentence, score, order++));
            }
        }
        if (candidates.isEmpty()) return null;
        candidates.sort(Comparator.comparingDouble(Candidate::score).reversed().thenComparingInt(Candidate::order));
        int perSource = multiDocument ? 1 : 2;
        int max = multiDocument ? Math.min(10, sources.size()) : 6;
        Map<Integer, Integer> used = new HashMap<>();
        Set<String> seen = new HashSet<>();
        List<Candidate> chosen = new ArrayList<>();
        for (Candidate c : candidates) {
            if (chosen.size() >= max) break;
            if (used.getOrDefault(c.source(), 0) >= perSource) continue;
            String key = c.sentence().toLowerCase().replaceAll("[^a-z0-9]", "");
            if (!seen.add(key)) continue;
            used.merge(c.source(), 1, Integer::sum);
            chosen.add(c);
        }
        StringBuilder sb = new StringBuilder("**From your documents** — private mode: these are your documents' own sentences; no AI service was used.\n\n");
        for (Candidate c : chosen) {
            sb.append("- ").append(c.sentence()).append(" [").append(c.source()).append("]\n");
        }
        return sb.toString().strip();
    }
}
