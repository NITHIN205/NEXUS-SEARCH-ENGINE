package com.nexus.ai;

import com.nexus.dto.AnswerSourceDto;
import com.nexus.dto.ClaimDto;
import com.nexus.indexing.TextProcessor;
import com.nexus.service.AnswerServiceAccess;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class MultiDocAndClaimsTest {

    private final TextProcessor processor = new TextProcessor();

    @Test
    void detectsQuestionsThatSpanDocuments() {
        assertThat(AnswerServiceAccess.multi("Compare the advantages and disadvantages of all algorithms in my papers")).isTrue();
        assertThat(AnswerServiceAccess.multi("differences between BFS and DFS")).isTrue();
        assertThat(AnswerServiceAccess.multi("what is a deadlock")).isFalse();
    }

    @Test
    void evidenceMeterCountsDocumentsBehindEachSentence() {
        List<AnswerSourceDto> sources = List.of(
                src(1, 10, "Merge sort divides the array into halves and merges sorted halves in n log n time."),
                src(2, 20, "Merge sort runs in n log n time because it divides the array into halves and merges them."),
                src(3, 30, "Quick sort picks a pivot and partitions the array around the pivot element."));
        ClaimAnalyzer analyzer = new ClaimAnalyzer(processor);
        List<ClaimDto> claims = analyzer.analyze(
                "Merge sort divides the array into halves and merges them in n log n time [1]. "
                        + "Quick sort partitions the array around a pivot element [3]. "
                        + "Heap sort uses a binary heap structure for ordering elements.", sources);
        assertThat(claims).hasSize(3);
        assertThat(claims.get(0).documents()).isEqualTo(2);
        assertThat(claims.get(0).strength()).isEqualTo("MODERATE");
        assertThat(claims.get(1).strength()).isEqualTo("SINGLE");
        assertThat(claims.get(2).strength()).isEqualTo("UNSUPPORTED");
    }

    @Test
    void privateModeAnswerUsesOnlyDocumentSentences() {
        List<AnswerSourceDto> sources = List.of(src(1, 10, "A deadlock occurs when processes wait for each other forever. Unrelated line here about cats."));
        String answer = new ExtractiveAnswerer(processor).answer("what is a deadlock", sources, false);
        assertThat(answer).contains("A deadlock occurs when processes wait for each other forever. [1]");
        assertThat(answer).doesNotContain("cats");
    }

    private static AnswerSourceDto src(int i, long doc, String passage) {
        return new AnswerSourceDto(i, doc, "Doc " + doc, "PDF", 1.0, passage, false, "doc" + doc + ".pdf", 1, 0, 0);
    }
}
