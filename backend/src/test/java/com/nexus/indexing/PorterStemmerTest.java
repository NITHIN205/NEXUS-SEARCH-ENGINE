package com.nexus.indexing;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.assertEquals;

class PorterStemmerTest {

    private final PorterStemmer stemmer = new PorterStemmer();

    private void check(String word, String expected) {
        assertEquals(expected, stemmer.stem(word), "stem(" + word + ")");
    }

    @Test
    @DisplayName("Step 1a/1b: plurals and -ed/-ing")
    void pluralsAndParticiples() {
        check("caresses", "caress");
        check("ponies", "poni");
        check("cats", "cat");
        check("feed", "feed");
        check("agreed", "agre");
        check("plastered", "plaster");
        check("motoring", "motor");
        check("sing", "sing");
        check("conflated", "conflat");
        check("troubled", "troubl");
        check("sized", "size");
        check("hopping", "hop");
        check("falling", "fall");
        check("hissing", "hiss");
        check("filing", "file");
    }

    @Test
    @DisplayName("Steps 1c-5: derivational suffixes")
    void derivationalSuffixes() {
        check("happy", "happi");
        check("relational", "relat");
        check("conditional", "condit");
        check("generalization", "gener");
        check("electrical", "electr");
        check("hopefulness", "hope");
        check("adjustable", "adjust");
        check("controlling", "control");
    }

    @Test
    @DisplayName("Inflections of one word share a stem")
    void consistentStems() {
        assertEquals(stemmer.stem("distributed"), stemmer.stem("distributing"));
        assertEquals(stemmer.stem("index"), stemmer.stem("indexing"));
        assertEquals(stemmer.stem("system"), stemmer.stem("systems"));
        assertEquals("distribut", stemmer.stem("distributed"));
    }

    @Test
    @DisplayName("Short, numeric and non-ASCII tokens are left untouched")
    void untouched() {
        check("go", "go");
        check("2024", "2024");
        check("x86", "x86");
        check("привет", "привет");
    }
}
