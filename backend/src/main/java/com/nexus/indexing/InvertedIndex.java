package com.nexus.indexing;

import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.locks.ReentrantReadWriteLock;
import java.util.function.Supplier;

/**
 * In-memory inverted index: term -> (document id -> posting).
 *
 * <p>The authoritative copy of every posting is persisted in PostgreSQL ({@code index_entries});
 * this structure is the fast lookup layer that is rebuilt from the database on startup. All
 * operations are guarded by a read/write lock so searches see a consistent view while documents
 * are being added, removed or the whole index is swapped after a rebuild.
 */
public class InvertedIndex {

    private final ReentrantReadWriteLock lock = new ReentrantReadWriteLock();

    private Map<String, Map<Long, Posting>> postings = new HashMap<>();
    private Map<Long, Integer> documentLengths = new HashMap<>();
    private Map<Long, Set<String>> documentTerms = new HashMap<>();
    private long totalLength;
    private long totalPostings;

    /** Adds (or replaces) a document using freshly processed text. */
    public void addDocument(long documentId, ProcessedDocument document) {
        Map<String, Posting> entries = new HashMap<>();
        document.positions().forEach((term, positions) -> entries.put(term,
                new Posting(documentId, positions.size(), positions.stream().mapToInt(Integer::intValue).toArray())));
        addPostings(documentId, document.length(), entries);
    }

    /** Adds (or replaces) a document from already-built postings, e.g. when loading from the database. */
    public void addPostings(long documentId, int documentLength, Map<String, Posting> entries) {
        lock.writeLock().lock();
        try {
            removeInternal(documentId);
            Set<String> terms = new HashSet<>(entries.keySet());
            entries.forEach((term, posting) ->
                    postings.computeIfAbsent(term, t -> new HashMap<>()).put(documentId, posting));
            documentLengths.put(documentId, documentLength);
            documentTerms.put(documentId, terms);
            totalLength += documentLength;
            totalPostings += terms.size();
        } finally {
            lock.writeLock().unlock();
        }
    }

    /** Removes a document from every posting list. Returns true when the document was indexed. */
    public boolean removeDocument(long documentId) {
        lock.writeLock().lock();
        try {
            return removeInternal(documentId);
        } finally {
            lock.writeLock().unlock();
        }
    }

    private boolean removeInternal(long documentId) {
        Set<String> terms = documentTerms.remove(documentId);
        if (terms == null) {
            return false;
        }
        for (String term : terms) {
            Map<Long, Posting> list = postings.get(term);
            if (list != null) {
                list.remove(documentId);
                if (list.isEmpty()) {
                    postings.remove(term);
                }
            }
        }
        Integer length = documentLengths.remove(documentId);
        totalLength -= length == null ? 0 : length;
        totalPostings -= terms.size();
        return true;
    }

    public void clear() {
        lock.writeLock().lock();
        try {
            postings = new HashMap<>();
            documentLengths = new HashMap<>();
            documentTerms = new HashMap<>();
            totalLength = 0;
            totalPostings = 0;
        } finally {
            lock.writeLock().unlock();
        }
    }

    /** Atomically replaces this index's contents with another index (used after a full rebuild). */
    public void replaceWith(InvertedIndex other) {
        other.lock.readLock().lock();
        lock.writeLock().lock();
        try {
            postings = other.postings;
            documentLengths = other.documentLengths;
            documentTerms = other.documentTerms;
            totalLength = other.totalLength;
            totalPostings = other.totalPostings;
        } finally {
            lock.writeLock().unlock();
            other.lock.readLock().unlock();
        }
    }

    /** Runs a computation against a consistent snapshot of the index. */
    public <T> T read(Supplier<T> action) {
        lock.readLock().lock();
        try {
            return action.get();
        } finally {
            lock.readLock().unlock();
        }
    }

    public Map<Long, Posting> postings(String term) {
        return read(() -> {
            Map<Long, Posting> list = postings.get(term);
            return list == null ? Map.of() : Collections.unmodifiableMap(list);
        });
    }

    public int documentFrequency(String term) {
        return read(() -> {
            Map<Long, Posting> list = postings.get(term);
            return list == null ? 0 : list.size();
        });
    }

    public int documentCount() {
        return read(() -> documentLengths.size());
    }

    public int documentLength(long documentId) {
        return read(() -> documentLengths.getOrDefault(documentId, 0));
    }

    public boolean contains(long documentId) {
        return read(() -> documentLengths.containsKey(documentId));
    }

    public double averageDocumentLength() {
        return read(() -> documentLengths.isEmpty() ? 0.0 : (double) totalLength / documentLengths.size());
    }

    public int vocabularySize() {
        return read(() -> postings.size());
    }

    public long totalPostings() {
        return read(() -> totalPostings);
    }

    public long totalTokens() {
        return read(() -> totalLength);
    }

    /** Most widespread terms, by document frequency (ties broken alphabetically). */
    public List<TermStat> topTerms(int limit) {
        return topTerms(limit, null);
    }

    /** Most common terms counting only documents accepted by {@code allowed} (null = all). */
    public List<TermStat> topTerms(int limit, java.util.function.LongPredicate allowed) {
        return read(() -> {
            List<TermStat> stats = new ArrayList<>(postings.size());
            postings.forEach((term, list) -> {
                long total = 0;
                int df = 0;
                for (Posting p : list.values()) {
                    if (allowed != null && !allowed.test(p.documentId())) continue;
                    total += p.termFrequency();
                    df++;
                }
                if (df > 0) stats.add(new TermStat(term, df, total));
            });
            stats.sort(Comparator.comparingInt(TermStat::documentFrequency).reversed()
                    .thenComparing(Comparator.comparingLong(TermStat::totalFrequency).reversed())
                    .thenComparing(TermStat::term));
            return stats.size() > limit ? new ArrayList<>(stats.subList(0, limit)) : stats;
        });
    }

    public record TermStat(String term, int documentFrequency, long totalFrequency) {
    }
}
