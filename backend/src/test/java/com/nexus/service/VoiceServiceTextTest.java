package com.nexus.service;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class VoiceServiceTextTest {

    @Test
    void stripsMarkdownAndCitations() {
        String text = VoiceService.plainText("**Exception handling** uses `try` and *catch* blocks [1] 【2†L4-L7】.\n- finally runs always [1, 2]");
        assertThat(text).isEqualTo("Exception handling uses try and catch blocks. finally runs always");
    }
}
