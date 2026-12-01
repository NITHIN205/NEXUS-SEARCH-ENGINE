package com.nexus.indexing;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class TextProcessorTest {

    private final TextProcessor processor = new TextProcessor();

    @Test
    @DisplayName("Lowercases, strips punctuation and removes stop words")
    void basicPipeline() {
        List<String> terms = processor.queryTerms("The DISTRIBUTED, fault-tolerant Systems!");
        assertEquals(List.of("distribut", "fault", "toler", "system"), terms);
    }

    @Test
    @DisplayName("Removes diacritics during normalization")
    void diacritics() {
        assertEquals("cafe", processor.normalize("Café"));
        assertEquals(List.of("naiv", "resum"), processor.queryTerms("naïve résumé"));
    }

    @Test
    @DisplayName("Computes term frequencies, positions and document length")
    void process() {
        ProcessedDocument doc = processor.process("Search engines index documents. An index maps terms to documents.");
        assertEquals(2, (int) doc.termFrequencies().get("index"));
        assertEquals(2, (int) doc.termFrequencies().get("document"));
        assertEquals(1, (int) doc.termFrequencies().get("search"));
        assertEquals(List.of(2, 5), doc.positions().get("index"));
        // search engin index document index map term document  -> 8 kept tokens
        assertEquals(8, doc.length());
        assertFalse(doc.termFrequencies().containsKey("an"));
        assertFalse(doc.termFrequencies().containsKey("to"));
    }

    @Test
    @DisplayName("Keeps offsets into the original text")
    void offsets() {
        String text = "Hello, Wörld";
        List<TextProcessor.Token> tokens = processor.analyze(text);
        assertEquals(2, tokens.size());
        assertEquals("Wörld", text.substring(tokens.get(1).start(), tokens.get(1).end()));
        assertEquals("world", tokens.get(1).term());
    }

    @Test
    @DisplayName("Query made only of stop words or punctuation yields no terms")
    void emptyQueries() {
        assertTrue(processor.queryTerms("the of and !!!").isEmpty());
        assertTrue(processor.queryTerms("   ").isEmpty());
        assertEquals(List.of("2024"), processor.queryTerms("in 2024?"));
    }
}
