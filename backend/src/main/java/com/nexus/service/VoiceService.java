package com.nexus.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.nexus.ai.AiException;
import com.nexus.ai.LlmService;
import com.nexus.config.NexusProperties;
import com.nexus.dto.VoiceDtos;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Turns an AI answer into a short spoken lesson (teacher explaining to a student) and, when a
 * Sarvam key is configured, into natural Indian-English speech.
 */
@Service
public class VoiceService {

    private static final Logger log = LoggerFactory.getLogger(VoiceService.class);
    private static final int CACHE_SIZE = 40;

    private static final String TEACHER_SYSTEM = """
            You are a senior software engineer from India who mentors students, explaining a topic out loud
            like a good programming teacher in a live class. Turn the given answer into natural SPOKEN English.
            How to teach:
            - Open with the core idea in one plain sentence, the way a developer would say it to a junior.
            - Explain HOW it works step by step, like reading code: what you write first, what happens at runtime,
              what the program does next. Use "first", "now", "next", "so", "basically".
            - If the answer mentions syntax or keywords, walk through a tiny example by voice, e.g.
              "you write try, open curly brace, put the risky code inside, close it, then write catch ...".
              Keep any example consistent with the answer.
            - Add one practical programmer tip: a common mistake, a best practice or what interviewers ask,
              only if it follows directly from the answer.
            - Finish with a one-line summary and a quick question to check understanding.
            Strict rules:
            - Do not contradict or go beyond the answer's facts; no invented numbers, versions or APIs.
            - Spoken text only: no markdown, bullets, symbols, emojis, citation numbers or code blocks.
              Say symbols as words ("dot", "equals", "curly brace", "semicolon") only when it helps.
            - Sound human and relaxed, not robotic: short sentences, contractions like "it's" and "you'll".
            - Between 110 and 220 words.
            """;


    private final LlmService llm;
    private final NexusProperties.Sarvam sarvam;
    private final ObjectMapper mapper;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final Map<String, String> scriptCache = Collections.synchronizedMap(lru());
    private final Map<String, byte[]> audioCache = Collections.synchronizedMap(lru());

    public VoiceService(LlmService llm, NexusProperties properties, ObjectMapper mapper) {
        this.llm = llm;
        this.sarvam = properties.getSarvam();
        this.mapper = mapper;
    }

    private static <V> LinkedHashMap<String, V> lru() {
        return new LinkedHashMap<>(64, 0.75f, true) {
            @Override
            protected boolean removeEldestEntry(Map.Entry<String, V> eldest) {
                return size() > CACHE_SIZE;
            }
        };
    }

    public VoiceDtos.VoiceStatus status() {
        return new VoiceDtos.VoiceStatus(sarvam.isConfigured(),
                sarvam.isConfigured() ? sarvam.getSpeaker() : null, llm.isConfigured());
    }

    /** A spoken, teacher-style version of the answer; falls back to the plain answer text. */
    public VoiceDtos.NarrateResponse narrate(VoiceDtos.NarrateRequest request) {
        String plain = plainText(request.answer());
        if (!llm.isConfigured() || plain.isBlank() || com.nexus.vault.Scope.current().privateMode()) {
            return new VoiceDtos.NarrateResponse(plain, false);
        }
        String question = request.question() == null ? "" : request.question().trim();
        String key = question + "\u0000" + plain;
        String cached = scriptCache.get(key);
        if (cached != null) {
            return new VoiceDtos.NarrateResponse(cached, true);
        }
        try {
            String prompt = (question.isEmpty() ? "" : "Student's question: " + question + "\n\n")
                    + "Answer to explain aloud:\n" + plain;
            String script = plainText(llm.generate(TEACHER_SYSTEM, prompt, 0.7).text());
            if (script.length() < 20) {
                return new VoiceDtos.NarrateResponse(plain, false);
            }
            if (script.length() > 2300) {
                script = script.substring(0, script.lastIndexOf('.', 2300) + 1);
            }
            scriptCache.put(key, script);
            return new VoiceDtos.NarrateResponse(script, true);
        } catch (RuntimeException e) {
            log.warn("Teacher narration failed, using the answer text: {}", e.getMessage());
            return new VoiceDtos.NarrateResponse(plain, false);
        }
    }

    /** MP3 speech in a natural Indian-English voice (Sarvam Bulbul). */
    public byte[] speak(String text) {
        if (com.nexus.vault.Scope.current().privateMode()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "PRIVATE_MODE",
                    "Private mode is on: the browser's own voice is used so no text leaves NEXUS.");
        }
        if (!sarvam.isConfigured()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "VOICE_NOT_CONFIGURED",
                    "Natural voice is not configured; the browser voice is used instead.");
        }
        String clean = plainText(text);
        byte[] cached = audioCache.get(clean);
        if (cached != null) {
            return cached;
        }
        // Configured voice first; if Sarvam rejects it (renamed persona, model change), try known-good ones.
        String[][] voices = {
                {sarvam.getModel(), sarvam.getSpeaker()},
                {"bulbul:v4-flash", "kalpit_en_edtech"},
                {"bulbul:v4-flash", "shubh_en_narration"},
                {"bulbul:v3", "shubh"}};
        AiException last = null;
        java.util.Set<String> tried = new java.util.HashSet<>();
        for (String[] v : voices) {
            if (!tried.add(v[0] + "/" + v[1])) continue;
            try {
                byte[] audio = synthesize(clean, v[0], v[1]);
                audioCache.put(clean, audio);
                return audio;
            } catch (VoiceRejected e) {
                log.warn("Sarvam rejected voice {} / {}: {}", v[0], v[1], e.getMessage());
                last = new AiException(HttpStatus.BAD_GATEWAY, "VOICE_FAILED",
                        "The natural voice service is unavailable right now (Sarvam: " + e.getMessage() + ").");
            }
        }
        throw last;
    }

    /** Sarvam answered 400: this model/speaker combination is not accepted. */
    private static final class VoiceRejected extends RuntimeException {
        VoiceRejected(String message) {
            super(message);
        }
    }

    private byte[] synthesize(String clean, String model, String speaker) {
        try {
            ObjectNode body = mapper.createObjectNode()
                    .put("text", clean)
                    .put("target_language_code", "en-IN")
                    .put("model", model)
                    .put("speaker", speaker)
                    .put("pace", sarvam.getPace())
                    .put("speech_sample_rate", 24000)
                    .put("output_audio_codec", "mp3");
            HttpResponse<String> response = http.send(HttpRequest.newBuilder()
                    .uri(URI.create(sarvam.getEndpoint()))
                    .timeout(Duration.ofSeconds(45))
                    .header("Content-Type", "application/json")
                    .header("api-subscription-key", sarvam.getApiKey())
                    .POST(HttpRequest.BodyPublishers.ofString(body.toString(), StandardCharsets.UTF_8))
                    .build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() == 400 && response.body().toLowerCase().contains("speaker")) {
                throw new VoiceRejected(response.body().substring(0, Math.min(200, response.body().length())));
            }
            if (response.statusCode() / 100 != 2) {
                log.warn("Sarvam TTS returned {}: {}", response.statusCode(),
                        response.body().substring(0, Math.min(300, response.body().length())));
                throw new AiException(response.statusCode() == 429 ? HttpStatus.TOO_MANY_REQUESTS : HttpStatus.BAD_GATEWAY,
                        "VOICE_FAILED", "The natural voice service is unavailable right now (Sarvam " + response.statusCode() + ": "
                        + response.body().substring(0, Math.min(200, response.body().length())) + ").");
            }
            JsonNode audios = mapper.readTree(response.body()).path("audios");
            StringBuilder b64 = new StringBuilder();
            audios.forEach(a -> b64.append(a.asText()));
            if (b64.isEmpty()) {
                throw new AiException(HttpStatus.BAD_GATEWAY, "VOICE_FAILED", "The voice service returned no audio.");
            }
            return Base64.getDecoder().decode(b64.toString());
        } catch (AiException | VoiceRejected e) {
            throw e;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "VOICE_FAILED", "Voice generation was interrupted.", e);
        } catch (Exception e) {
            throw new AiException(HttpStatus.BAD_GATEWAY, "VOICE_FAILED",
                    "The natural voice service is unavailable right now (" + e.getClass().getSimpleName() + ": " + e.getMessage() + ").", e);
        }
    }

    /** Strips Markdown, citation markers and symbols so text reads naturally. */
    static String plainText(String text) {
        if (text == null) return "";
        return text
                .replaceAll("【[^】]*】", "")
                .replaceAll("\\[\\d{1,2}(?:\\s*[,;]\\s*\\d{1,2})*]", "")
                .replaceAll("```[\\s\\S]*?```", " ")
                .replaceAll("\\*\\*([^*]+)\\*\\*", "$1")
                .replaceAll("\\*([^*\\s][^*]*)\\*", "$1")
                .replaceAll("`([^`]+)`", "$1")
                .replaceAll("(?m)^#{1,4}\\s+", "")
                .replaceAll("(?m)^\\s*(?:[-*•]|\\d+[.)])\\s+", "")
                .replaceAll("\\s*\\n+\\s*", ". ")
                .replaceAll("\\.(\\s*\\.)+", ".")
                .replaceAll("[:;]\\s*\\.", ".")
                .replaceAll("\\s{2,}", " ")
                .replaceAll("\\s+([.,!?])", "$1")
                .trim();
    }
}
