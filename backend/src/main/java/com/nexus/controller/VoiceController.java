package com.nexus.controller;

import com.nexus.dto.VoiceDtos;
import com.nexus.service.VoiceService;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import org.springframework.http.CacheControl;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/voice")
@Tag(name = "NEXUS Voice", description = "Teacher-style spoken explanations of AI answers")
public class VoiceController {

    private final VoiceService voice;

    public VoiceController(VoiceService voice) {
        this.voice = voice;
    }

    @GetMapping("/status")
    @Operation(summary = "Whether a natural Indian-English voice is configured")
    public VoiceDtos.VoiceStatus status() {
        return voice.status();
    }

    @PostMapping("/narrate")
    @Operation(summary = "Rewrite an answer as a short spoken lesson, like a teacher explaining to a student")
    public VoiceDtos.NarrateResponse narrate(@Valid @RequestBody VoiceDtos.NarrateRequest request) {
        return voice.narrate(request);
    }

    @PostMapping(value = "/speak", produces = "audio/mpeg")
    @Operation(summary = "Speak text in a natural Indian-English voice (MP3)")
    public ResponseEntity<byte[]> speak(@Valid @RequestBody VoiceDtos.SpeakRequest request) {
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("audio/mpeg"))
                .cacheControl(CacheControl.noStore())
                .body(voice.speak(request.text()));
    }
}
