package com.nexus.indexing;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class InvertedIndexTest {

    private final TextProcessor processor = new TextProcessor();
    private InvertedIndex index;

    @BeforeEach
    void setUp() {
        index = new InvertedIndex();
        index.addDocument(1, processor.process("raft consensus leader election log replication"));
        index.addDocument(2, processor.process("paxos consensus protocol"));
        index.addDocument(3, processor.process("react components and hooks"));
    }

    @Test
    @DisplayName("Maps terms to the documents that contain them")
    void postings() {
        assertEquals(2, index.documentFrequency("consensu"));
        assertTrue(index.postings("consensu").containsKey(1L));
        assertTrue(index.postings("consensu").containsKey(2L));
        assertEquals(0, index.documentFrequency("kubernet"));
        assertEquals(1, index.postings("raft").get(1L).termFrequency());
        assertEquals(0, index.postings("raft").get(1L).positions()[0]);
    }

    @Test
    @DisplayName("Tracks collection statistics")
    void statistics() {
        assertEquals(3, index.documentCount());
        assertEquals(6, index.documentLength(1));
        assertEquals((6 + 3 + 3) / 3.0, index.averageDocumentLength(), 1e-9);
        assertEquals(index.vocabularySize(), index.topTerms(1000).size());
        assertEquals("consensu", index.topTerms(1).get(0).term());
    }

    @Test
    @DisplayName("Removing a document removes it from every posting list")
    void remove() {
        assertTrue(index.removeDocument(1));
        assertFalse(index.contains(1));
        assertEquals(1, index.documentFrequency("consensu"));
        assertEquals(0, index.documentFrequency("raft"));
        assertEquals(2, index.documentCount());
        assertEquals(3.0, index.averageDocumentLength(), 1e-9);
        assertFalse(index.removeDocument(1));
    }

    @Test
    @DisplayName("Re-adding a document replaces its old postings")
    void replace() {
        index.addDocument(2, processor.process("kubernetes scheduling"));
        assertEquals(1, index.documentFrequency("consensu"));
        assertEquals(1, index.documentFrequency("kubernet"));
        assertEquals(3, index.documentCount());
    }

    @Test
    @DisplayName("replaceWith swaps the whole index atomically")
    void replaceWith() {
        InvertedIndex fresh = new InvertedIndex();
        fresh.addDocument(9, processor.process("brand new corpus"));
        index.replaceWith(fresh);
        assertEquals(1, index.documentCount());
        assertEquals(0, index.documentFrequency("raft"));
        assertEquals(1, index.documentFrequency("corpu"));
    }
}
