package com.nexus.config;

import com.nexus.indexing.InvertedIndex;
import com.nexus.indexing.TextProcessor;
import com.nexus.search.Bm25Scorer;
import com.nexus.search.ConsistentSearcher;
import com.nexus.search.SearchEngine;
import com.nexus.search.SnippetGenerator;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Wires the framework-independent search engine core into the Spring context. */
@Configuration
public class SearchEngineConfig {

    @Bean
    public TextProcessor textProcessor() {
        return new TextProcessor();
    }

    @Bean
    public InvertedIndex invertedIndex() {
        return new InvertedIndex();
    }

    @Bean
    public Bm25Scorer bm25Scorer(NexusProperties properties) {
        NexusProperties.Bm25 bm25 = properties.getSearch().getBm25();
        return new Bm25Scorer(bm25.getK1(), bm25.getB());
    }

    @Bean
    public SearchEngine searchEngine(InvertedIndex index, TextProcessor textProcessor, Bm25Scorer bm25Scorer) {
        return new SearchEngine(index, textProcessor, bm25Scorer);
    }

    @Bean
    public ConsistentSearcher consistentSearcher(SearchEngine searchEngine, InvertedIndex index) {
        return new ConsistentSearcher(searchEngine, index);
    }

    @Bean
    public SnippetGenerator snippetGenerator(TextProcessor textProcessor) {
        return new SnippetGenerator(textProcessor);
    }
}
