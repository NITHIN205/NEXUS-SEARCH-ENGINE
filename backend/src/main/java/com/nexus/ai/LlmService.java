package com.nexus.ai;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** One place to call the configured language model: Groq when GROQ_API_KEY is set, otherwise Gemini. */
@Service
public class LlmService {

    private final GroqClient groq;
    private final GeminiClient gemini;
    private final ObjectMapper mapper;

    public LlmService(GroqClient groq, GeminiClient gemini, ObjectMapper mapper) {
        this.groq = groq;
        this.gemini = gemini;
        this.mapper = mapper;
    }

    public boolean isConfigured() {
        return groq.isConfigured() || gemini.isConfigured();
    }

    /** Display name of the model in use, e.g. "groq/openai/gpt-oss-120b"; null when not configured. */
    public String model() {
        if (groq.isConfigured()) {
            return "groq/" + groq.model();
        }
        return gemini.isConfigured() ? gemini.model() : null;
    }

    public GeminiClient.Generation generate(String system, String prompt, double temperature) {
        return groq.isConfigured()
                ? groq.generate(system, prompt, temperature)
                : gemini.generate(system, prompt, temperature);
    }

    /** Like {@link #generate} but allows a long answer (up to ~6k tokens, 75 s) — used for research reports. */
    public GeminiClient.Generation generateLong(String system, String prompt, double temperature) {
        GroqClient.LONG_OUTPUT.set(new int[]{6000, 75});
        try {
            return generate(system, prompt, temperature);
        } finally {
            GroqClient.LONG_OUTPUT.remove();
        }
    }

    /**
     * Streams an answer for a multi-turn conversation. With Groq the text arrives token by token; with the
     * Gemini fallback the whole answer is produced first and then passed on in small pieces.
     */
    public GeminiClient.Generation streamChat(List<GroqClient.ChatTurn> turns, double temperature, int maxTokens,
                                              java.util.function.Consumer<String> onDelta,
                                              java.util.function.BooleanSupplier cancelled) {
        return streamChat(turns, temperature, maxTokens, "low", onDelta, cancelled);
    }

    /** As above; {@code reasoningEffort} lets reasoning models think longer (used for maths). */
    public GeminiClient.Generation streamChat(List<GroqClient.ChatTurn> turns, double temperature, int maxTokens,
                                              String reasoningEffort,
                                              java.util.function.Consumer<String> onDelta,
                                              java.util.function.BooleanSupplier cancelled) {
        if (groq.isConfigured()) {
            return groq.stream(turns, temperature, maxTokens, reasoningEffort, onDelta, cancelled);
        }
        StringBuilder system = new StringBuilder();
        StringBuilder convo = new StringBuilder();
        for (GroqClient.ChatTurn t : turns) {
            if ("system".equals(t.role())) system.append(t.content()).append("\n");
            else convo.append(t.role().toUpperCase(java.util.Locale.ROOT)).append(": ").append(t.content()).append("\n\n");
        }
        GeminiClient.Generation g = gemini.generate(system.toString(), convo.toString(), temperature);
        String text = g.text();
        for (int i = 0; i < text.length() && !cancelled.getAsBoolean(); i += 24) {
            onDelta.accept(text.substring(i, Math.min(text.length(), i + 24)));
        }
        return g;
    }

    /** Generates and parses a JSON object; tolerates code fences or text around the object. */
    public JsonNode generateJson(String system, String prompt, double temperature) {
        String text = generate(system, prompt, temperature).text();
        int start = text.indexOf('{');
        int end = text.lastIndexOf('}');
        if (start < 0 || end <= start) {
            throw new AiException(HttpStatus.BAD_GATEWAY, "AI_BAD_FORMAT", "The AI returned an unexpected format. Try again.");
        }
        try {
            return mapper.readTree(text.substring(start, end + 1));
        } catch (Exception e) {
            throw new AiException(HttpStatus.BAD_GATEWAY, "AI_BAD_FORMAT", "The AI returned an unexpected format. Try again.", e);
        }
    }
}
