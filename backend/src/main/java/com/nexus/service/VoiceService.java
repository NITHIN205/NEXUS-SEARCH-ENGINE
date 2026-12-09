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
            You are a friendly, experienced Indian teacher explaining a topic aloud to a student.
            Rewrite the given answer as natural SPOKEN English, the way a good teacher talks in class.
            Rules:
            - Use ONLY the facts in the answer. Never add facts, numbers or claims that are not in it.
            - Start warmly and simply, e.g. "Okay, so let us understand ..." or "See, the idea is very simple."
            - Short sentences. Explain step by step. Use "first", "next", "now", "so" to connect ideas.
            - If it helps, give one small everyday example or analogy that does not add new technical facts.
            - End with a one-line recap and a gentle check question, e.g. "So, can you tell me what ... does?"
            - Plain text only: no markdown, bullets, symbols, code blocks, emojis or citation numbers.
            - Write code keywords as words a teacher would say (for example "try block", "catch block").
            - Between 80 and 170 words.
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
        if (!llm.isConfigured() || plain.isBlank()) {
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
            String script = plainText(llm.generate(TEACHER_SYSTEM, prompt, 0.6).text());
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
        if (!sarvam.isConfigured()) {
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "VOICE_NOT_CONFIGURED",
                    "Natural voice is not configured; the browser voice is used instead.");
        }
        String clean = plainText(text);
        byte[] cached = audioCache.get(clean);
        if (cached != null) {
            return cached;
        }
        try {
            ObjectNode body = mapper.createObjectNode()
                    .put("text", clean)
                    .put("target_language_code", "en-IN")
                    .put("model", sarvam.getModel())
                    .put("speaker", sarvam.getSpeaker())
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
            if (response.statusCode() / 100 != 2) {
                log.warn("Sarvam TTS returned {}: {}", response.statusCode(),
                        response.body().substring(0, Math.min(300, response.body().length())));
                throw new AiException(response.statusCode() == 429 ? HttpStatus.TOO_MANY_REQUESTS : HttpStatus.BAD_GATEWAY,
                        "VOICE_FAILED", "The natural voice service is unavailable right now.");
            }
            JsonNode audios = mapper.readTree(response.body()).path("audios");
            StringBuilder b64 = new StringBuilder();
            audios.forEach(a -> b64.append(a.asText()));
            if (b64.isEmpty()) {
                throw new AiException(HttpStatus.BAD_GATEWAY, "VOICE_FAILED", "The voice service returned no audio.");
            }
            byte[] audio = Base64.getDecoder().decode(b64.toString());
            audioCache.put(clean, audio);
            return audio;
        } catch (AiException e) {
            throw e;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AiException(HttpStatus.SERVICE_UNAVAILABLE, "VOICE_FAILED", "Voice generation was interrupted.", e);
        } catch (Exception e) {
            throw new AiException(HttpStatus.BAD_GATEWAY, "VOICE_FAILED", "The natural voice service is unavailable right now.", e);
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
