package com.nexus.ai;

import com.nexus.indexing.TextProcessor;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class PassageSelectorTest {

    private final TextProcessor processor = new TextProcessor();
    private final PassageSelector selector = new PassageSelector(processor);

    @Test
    void picksThePassageThatMentionsTheQuestionTerms() {
        String filler = "Networks route packets between hosts using tables. ".repeat(40);
        String target = "Polymorphism lets one interface have many implementations in Java. ";
        String text = filler + target + filler;

        List<Passage> passages = selector.select(text, processor.queryTerms("what is polymorphism in java"), 1);

        assertThat(passages).hasSize(1);
        assertThat(passages.get(0).text()).contains("Polymorphism");
    }

    @Test
    void returnsNothingForEmptyContent() {
        assertThat(selector.select("", List.of("java"), 2)).isEmpty();
        assertThat(selector.select("  ", List.of("java"), 2)).isEmpty();
    }

    @Test
    void shortDocumentIsReturnedWhole() {
        List<Passage> passages = selector.select("Java supports inheritance.", List.of("java"), 2);
        assertThat(passages).hasSize(1);
        assertThat(passages.get(0).text()).isEqualTo("Java supports inheritance.");
    }
}
