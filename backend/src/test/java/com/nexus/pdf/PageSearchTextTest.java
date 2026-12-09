package com.nexus.pdf;

import com.nexus.indexing.TextProcessor;
import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

class PageSearchTextTest {

    private static final String PAGE = """
            4.2 Exception Handling

            An exception is an event that disrupts the normal flow of a program.

            Java uses try, catch and finally blocks. Code that may throw is placed
            inside try, and the catch block handles the error.

            4.3 Inheritance

            A subclass acquires the fields and methods of its superclass.""";

    private final PageSearchService service = new PageSearchService(null, new TextProcessor(), null);

    @Test
    void queryWordsDropStopWordsAndPunctuation() {
        assertThat(PageSearchService.queryWords("What is the try-catch block?")).containsExactly("try", "catch", "block");
        assertThat(PageSearchService.queryWords("the")).containsExactly("the");
    }

    @Test
    void sectionIsTheClosestHeadingAboveTheMatch() {
        int offset = PAGE.indexOf("A subclass");
        assertThat(PageSearchService.section(PAGE, offset)).isEqualTo("4.3 Inheritance");
        assertThat(PageSearchService.section(PAGE, PAGE.indexOf("Java uses"))).isEqualTo("4.2 Exception Handling");
    }

    @Test
    void headingDetection() {
        assertThat(PageSearchService.isHeading("4.2 Exception Handling")).isTrue();
        assertThat(PageSearchService.isHeading("CONGESTION CONTROL")).isTrue();
        assertThat(PageSearchService.isHeading("Routing Algorithms")).isTrue();
        assertThat(PageSearchService.isHeading("An exception is an event that disrupts the normal flow of a program.")).isFalse();
        assertThat(PageSearchService.isHeading("int x = 5;")).isFalse();
    }

    @Test
    void bestParagraphIsVerbatimPageTextWithTheMatch() {
        TextProcessor tp = new TextProcessor();
        var best = service.bestParagraph(PAGE, Set.copyOf(tp.queryTerms("catch block")), Set.of());
        assertThat(best.text()).contains("Java uses try, catch and finally blocks.");
        assertThat(PAGE.replaceAll("\\s+", " ")).contains(best.text().replace(" …", "").replace("… ", "").replaceAll("\\s+", " "));
        assertThat(best.matched()).contains("catch");
    }

    @Test
    void headingMatchIsExtendedWithTheFollowingText() {
        TextProcessor tp = new TextProcessor();
        var best = service.bestParagraph(PAGE, Set.copyOf(tp.queryTerms("inheritance")), Set.of());
        assertThat(best.text()).startsWith("4.3 Inheritance").contains("A subclass acquires");
    }

    @Test
    void paragraphSpansCoverNonBlankBlocks() {
        assertThat(PageSearchService.paragraphSpans(PAGE)).hasSize(5);
    }
}
