package com.nexus.service;

import com.nexus.entity.DocumentContent;
import com.nexus.entity.DocumentStatus;
import com.nexus.indexing.IndexService;
import com.nexus.indexing.StopWords;
import com.nexus.repository.DocumentContentRepository;
import com.nexus.repository.DocumentRepository;
import org.springframework.stereotype.Service;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * Autocomplete from the real words in the indexed documents (not stems): completes the word being typed
 * and suggests the most common next words. Rebuilt lazily whenever the index changes.
 */
@Service
public class WordCompletionService {

    private static final Pattern WORD = Pattern.compile("[\\p{L}][\\p{L}\\p{Nd}'+#-]{1,40}");

    private final IndexService indexService;
    private final DocumentRepository documentRepository;
    private final DocumentContentRepository contentRepository;

    /** One vocabulary per library (0 = public, otherwise a private workspace), so words never leak across. */
    private final Map<Long, Vocabulary> vocabularies = new java.util.concurrent.ConcurrentHashMap<>();

    public WordCompletionService(IndexService indexService, DocumentRepository documentRepository,
                                 DocumentContentRepository contentRepository) {
        this.indexService = indexService;
        this.documentRepository = documentRepository;
        this.contentRepository = contentRepository;
    }

    /** Full-query completions for the text typed so far. */
    public List<String> complete(String input, int limit) {
        String text = input == null ? "" : input.replaceAll("\\s+", " ");
        if (text.isBlank() || limit <= 0) {
            return List.of();
        }
        Vocabulary v = vocabulary();
        boolean endsWithSpace = text.endsWith(" ");
        String trimmed = text.strip();
        int lastSpace = trimmed.lastIndexOf(' ');
        String head = lastSpace < 0 ? "" : trimmed.substring(0, lastSpace + 1);
        String last = lastSpace < 0 ? trimmed : trimmed.substring(lastSpace + 1);
        List<String> out = new ArrayList<>();

        if (endsWithSpace) {
            // Suggest likely next words after the last word typed.
            Map<String, Integer> next = v.bigrams.getOrDefault(normalize(last), Map.of());
            next.entrySet().stream()
                    .sorted(Map.Entry.<String, Integer>comparingByValue().reversed())
                    .limit(limit)
                    .forEach(e -> out.add(trimmed + " " + v.display.getOrDefault(e.getKey(), e.getKey())));
            return out;
        }

        String prefix = normalize(last);
        if (prefix.length() < 2) {
            return List.of();
        }
        v.words.subMap(prefix, prefix + Character.MAX_VALUE).entrySet().stream()
                .filter(e -> !e.getKey().equals(prefix))
                .sorted(Map.Entry.<String, Integer>comparingByValue().reversed())
                .limit(limit)
                .forEach(e -> out.add(head + v.display.getOrDefault(e.getKey(), e.getKey())));
        return out;
    }

    /** Most frequent meaningful words, for grounding AI suggestions. */
    public List<String> topWords(int limit) {
        return vocabulary().words.entrySet().stream()
                .filter(e -> e.getKey().length() > 3)
                .sorted(Map.Entry.<String, Integer>comparingByValue().reversed())
                .limit(limit)
                .map(e -> vocabulary().display.getOrDefault(e.getKey(), e.getKey()))
                .toList();
    }

    private Vocabulary vocabulary() {
        long version = indexService.index().documentCount() * 1_000_003L + indexService.index().totalTokens();
        com.nexus.vault.Scope scope = com.nexus.vault.Scope.current();
        long key = scope.sqlWorkspace();
        Vocabulary v = vocabularies.get(key);
        if (v == null || v.version != version) {
            synchronized (this) {
                v = vocabularies.get(key);
                if (v == null || v.version != version) {
                    v = build(version, scope);
                    if (vocabularies.size() > 50) vocabularies.clear();
                    vocabularies.put(key, v);
                }
            }
        }
        return v;
    }

    private Vocabulary build(long version, com.nexus.vault.Scope scope) {
        Set<Long> indexed = documentRepository.findByStatus(DocumentStatus.INDEXED).stream()
                .filter(scope::matches).map(d -> d.getId()).collect(Collectors.toSet());
        TreeMap<String, Integer> words = new TreeMap<>();
        Map<String, Map<String, Integer>> bigrams = new HashMap<>();
        Map<String, Map<String, Integer>> casing = new HashMap<>();
        for (DocumentContent content : contentRepository.findAllById(indexed)) {
            Matcher m = WORD.matcher(content.getContent() == null ? "" : content.getContent());
            String previous = null;
            int previousEnd = -1;
            while (m.find()) {
                String raw = m.group().replaceAll("['+#-]+$", "");
                String key = normalize(raw);
                if (key.length() < 2) {
                    previous = null;
                    continue;
                }
                boolean stop = StopWords.isStopWord(key);
                if (!stop) {
                    words.merge(key, 1, Integer::sum);
                    casing.computeIfAbsent(key, k -> new HashMap<>()).merge(raw, 1, Integer::sum);
                }
                // Only pair words separated by plain spaces (same sentence fragment).
                if (previous != null && !stop && m.start() - previousEnd <= 2) {
                    bigrams.computeIfAbsent(previous, k -> new HashMap<>()).merge(key, 1, Integer::sum);
                }
                previous = stop ? null : key;
                previousEnd = m.end();
            }
        }
        Map<String, String> display = new HashMap<>();
        casing.forEach((k, forms) -> display.put(k, forms.entrySet().stream()
                .max(Comparator.comparingInt(Map.Entry::getValue)).map(Map.Entry::getKey).orElse(k)));
        // Keep the vocabulary compact: drop words seen once in very large corpora.
        if (words.size() > 50_000) {
            words.values().removeIf(c -> c < 2);
        }
        return new Vocabulary(version, words, bigrams, display);
    }

    private static String normalize(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFKC).toLowerCase(Locale.ROOT);
    }

    private record Vocabulary(long version, TreeMap<String, Integer> words,
                              Map<String, Map<String, Integer>> bigrams, Map<String, String> display) {
    }
}
