package com.nexus.chat;

import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class ChatCitationTest {

    private static ChatService.ChatSource src(String id) {
        return new ChatService.ChatSource(id, id.startsWith("D") ? "document" : "web", "t", null, null, null, null, null, "p", null, false);
    }

    @Test
    void keepsRealCitationsAndRemovesInventedOnes() {
        ChatService.Checked c = ChatService.checkCitations("Normalization removes redundancy [D1]. AI grew fast [W2][W9]. Made up [D7].",
                List.of(src("D1"), src("W1"), src("W2")));
        assertThat(c.text()).isEqualTo("Normalization removes redundancy [D1]. AI grew fast [W2]. Made up .");
        assertThat(c.cited()).containsExactly("D1", "W2");
        assertThat(c.removed()).isEqualTo(2);
    }

    @Test
    void uncitedShareIgnoresCode() {
        String text = "A long paragraph that explains something in detail without any citation at all, purely from knowledge.\n\n"
                + "```java\nclass A {}\n```\n\nAnother long paragraph which does cite the web for a recent fact about this topic [W1].";
        assertThat(ChatService.uncitedShare(text)).isEqualTo(0.5);
    }

    @Test
    void modesAndTitles() {
        assertThat(ChatService.normalizeMode("WEB")).isEqualTo("web");
        assertThat(ChatService.normalizeMode("weird")).isEqualTo("auto");
        assertThat(ChatService.title("x".repeat(100))).hasSizeLessThanOrEqualTo(70);
    }

    @Test
    void recognisesRecentAndDocumentQuestions() {
        assertThat(ChatService.isRecent("What are the latest developments in AI?")).isTrue();
        assertThat(ChatService.isRecent("Explain normalization using my notes and current web research")).isFalse();
        assertThat(ChatService.isRecent("Compare PostgreSQL and MongoDB")).isFalse();
    }

    @Test
    void acceptsOtherCitationStyles() {
        ChatService.Checked c = ChatService.checkCitations("2NF removes partial dependencies【D1】【D2】. 3NF【W4†L3-L9】. Both [D1, W4].",
                List.of(src("D1"), src("D2"), src("W4")));
        assertThat(c.text()).isEqualTo("2NF removes partial dependencies[D1][D2]. 3NF[W4]. Both [D1][W4].");
        assertThat(c.cited()).containsExactly("D1", "D2", "W4");
    }
}
