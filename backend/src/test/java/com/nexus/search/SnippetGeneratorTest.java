package com.nexus.search;

import com.nexus.indexing.TextProcessor;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SnippetGeneratorTest {

    private final TextProcessor processor = new TextProcessor();
    private final SnippetGenerator generator = new SnippetGenerator(processor, 20);

    @Test
    @DisplayName("Picks the passage containing the query terms and highlights them")
    void picksRelevantPassage() {
        StringBuilder text = new StringBuilder();
        for (int i = 0; i < 80; i++) text.append("filler word number ").append(i).append(". ");
        text.append("The inverted index maps every term to its postings. ");
        for (int i = 0; i < 80; i++) text.append("more filler ").append(i).append(". ");

        SnippetGenerator.Snippet snippet = generator.generate(text.toString(), processor.queryTerms("indexing postings"));
        assertTrue(snippet.text().contains("inverted index maps every term to its postings"), snippet.text());
        assertTrue(snippet.text().startsWith("…"));
        assertTrue(snippet.text().endsWith("…"));
        assertEquals(2, snippet.highlights().size());
        SnippetGenerator.Highlight first = snippet.highlights().get(0);
        assertEquals("index", snippet.text().substring(first.start(), first.end()));
        assertEquals("postings", snippet.surfaceForms().get("post"));
    }

    @Test
    @DisplayName("Falls back to the document opening when nothing matches")
    void fallback() {
        SnippetGenerator.Snippet snippet = generator.generate("Short   text\nwith  spacing.", List.of("zzz"));
        assertEquals("Short text with spacing.", snippet.text());
        assertTrue(snippet.highlights().isEmpty());
    }

    @Test
    @DisplayName("Highlight offsets survive whitespace collapsing")
    void whitespace() {
        String text = "Alpha\n\n\n   beta    gamma";
        SnippetGenerator.Snippet snippet = generator.generate(text, processor.queryTerms("gamma"));
        SnippetGenerator.Highlight h = snippet.highlights().get(0);
        assertEquals("gamma", snippet.text().substring(h.start(), h.end()));
        assertFalse(snippet.text().contains("\n"));
    }
}
