package com.nexus.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** Requests and responses for the spoken "teacher" explanation of an answer. */
public final class VoiceDtos {
    private VoiceDtos() {
    }

    public record NarrateRequest(@Size(max = 500) String question, @NotBlank @Size(max = 12000) String answer) {
    }

    public record NarrateResponse(String script, boolean generated) {
    }

    public record SpeakRequest(@NotBlank @Size(max = 2400) String text) {
    }

    public record VoiceStatus(boolean neuralVoice, String voice, boolean teacherMode) {
    }
}
