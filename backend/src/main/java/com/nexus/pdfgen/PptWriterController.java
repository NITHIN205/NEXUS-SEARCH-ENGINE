package com.nexus.pdfgen;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nexus.ai.LlmService;
import com.nexus.exception.NexusException;
import io.swagger.v3.oas.annotations.Operation;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;

/**
 * "Make a ppt on …" in Search: the AI plans the deck as JSON (slide types, text, speaker notes, picture ideas) and the
 * page designs it and builds a real .pptx file in the browser.
 */
@RestController
@RequestMapping("/api/ppt")
public class PptWriterController {

    private static final Logger log = LoggerFactory.getLogger(PptWriterController.class);

    private static final String SYSTEM = """
            You plan presentation decks. Reply with ONE JSON object and nothing else.

            Schema:
            {
              "title": "deck title (max 8 words)",
              "subtitle": "one short line",
              "theme": one of "midnight" | "aurora" | "ocean" | "sunset" | "forest" | "mono"  (pick what suits the topic:
                       tech/space -> midnight, creative/arts -> aurora, science/health/water -> ocean,
                       business/history/culture -> sunset, nature/environment/biology -> forest, formal/academic -> mono),
              "coverImage": "a vivid description of a cover picture for the topic, no text in it",
              "slides": [ slide, ... ]
            }
            Each slide has "type", the fields for that type, and "notes" (2-4 sentences the speaker can say):
              {"type":"section","title":"...","subtitle":"..."}                       a chapter divider
              {"type":"bullets","title":"...","bullets":["...","..."],"image":"optional picture description"}
              {"type":"two_column","title":"...","left":{"heading":"...","bullets":["..."]},"right":{"heading":"...","bullets":["..."]}}
              {"type":"stats","title":"...","stats":[{"value":"70%","label":"..."}]}  2-4 real, well-known figures
              {"type":"timeline","title":"...","steps":[{"label":"1990","text":"..."}]}  3-5 steps
              {"type":"quote","quote":"...","author":"..."}                           only real, correctly attributed quotes
              {"type":"cards","title":"...","cards":[{"heading":"...","text":"..."}]}  3-4 cards
              {"type":"closing","title":"Key takeaways","bullets":["..."],"subtitle":"Thank you"}

            Rules:
            - Follow the user's request: their number of slides, audience and focus. Otherwise make 9-12 slides.
            - Do not count the cover; the last slide is "closing". Use a varied mix of slide types, not only bullets.
            - At most 5 bullets per list, each at most 14 words. Card text at most 22 words. Titles at most 7 words.
            - Give an "image" on at most 2 bullets slides.
            - Facts must be accurate; if unsure of a figure, use a timeline or cards instead of stats.
            - Plain keyboard characters only (CO2, not subscripts; "-" for dashes). No emoji, no markdown.""";

    private final LlmService llm;
    private final ObjectMapper mapper;

    public PptWriterController(LlmService llm, ObjectMapper mapper) {
        this.llm = llm;
        this.mapper = mapper;
    }

    public record WriteRequest(String request) {
    }

    @PostMapping("/write")
    @Operation(summary = "Plan a slide deck for a request such as \"a 10 slide ppt on renewable energy\" (JSON)")
    public JsonNode write(@RequestBody WriteRequest body) {
        String request = body == null || body.request() == null ? "" : body.request().strip();
        if (request.length() < 3) {
            throw new NexusException(HttpStatus.BAD_REQUEST, "EMPTY_REQUEST", "Say what the presentation should be about.");
        }
        if (request.length() > 1500) request = request.substring(0, 1500);
        if (!llm.isConfigured()) {
            throw new NexusException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED", "The AI is not set up on the server.");
        }
        String prompt = "Today's date: " + LocalDate.now() + "\nPlan this presentation: " + request;
        Exception last = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            try {
                String text = llm.generateLong(SYSTEM, prompt, 0.5).text();
                int start = text.indexOf('{');
                int end = text.lastIndexOf('}');
                if (start < 0 || end <= start) throw new IllegalStateException("no JSON object in the answer");
                JsonNode deck = mapper.readTree(text.substring(start, end + 1));
                if (!deck.path("slides").isArray() || deck.path("slides").isEmpty()) {
                    throw new IllegalStateException("the deck has no slides");
                }
                return deck;
            } catch (NexusException e) {
                throw e;
            } catch (Exception e) {
                last = e;
                log.info("Deck plan attempt {} failed: {}", attempt + 1, e.getMessage());
            }
        }
        log.warn("Deck planning failed", last);
        throw new NexusException(HttpStatus.BAD_GATEWAY, "PPT_WRITE_FAILED", "The AI could not plan the slides. Please try again.");
    }
}
