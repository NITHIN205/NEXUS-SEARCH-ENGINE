package com.nexus.pdfgen;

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
import java.util.Map;

/**
 * "Generate a PDF about …" in Search: the AI writes the document (notes, questions and answers, a report …) as
 * Markdown and the page turns it into a PDF in the browser.
 */
@RestController
@RequestMapping("/api/pdf")
public class PdfWriterController {

    private static final Logger log = LoggerFactory.getLogger(PdfWriterController.class);

    private static final String SYSTEM = """
            You write documents that will be printed as a PDF. Follow the user's request exactly: if they ask for
            questions and answers, write numbered questions each followed by its answer; if they ask for a number of
            items, give exactly that many; if they ask for notes, a report, an essay, a summary, a study guide or a
            worksheet, write that. Use the level and length the request asks for; otherwise write a thorough, well
            organised document of about 800-1500 words.

            Format strictly as Markdown:
            - First line: "# " followed by a clear document title.
            - Use "## " and "### " for sections, "- " for bullet points, "1. " for numbered lists, **bold** for key terms.
            - For questions and answers write each as "**Q1.** question" on one line and "**Answer:** answer" on the next.
            - No tables, no images, no HTML, no code fences unless the topic is programming.
            - Use plain keyboard characters only: write formulas as CO2, H2O, x^2, 10^-3, use "-" for dashes and
              hyphens, "->" for arrows and words for Greek letters (alpha, beta, delta). No emoji.
            Do not add any remarks before or after the document.""";

    private final LlmService llm;

    public PdfWriterController(LlmService llm) {
        this.llm = llm;
    }

    public record WriteRequest(String request) {
    }

    @PostMapping("/write")
    @Operation(summary = "Write a document for a PDF from a request such as \"10 questions and answers on photosynthesis\"")
    public Map<String, String> write(@RequestBody WriteRequest body) {
        String request = body == null || body.request() == null ? "" : body.request().strip();
        if (request.length() < 3) {
            throw new NexusException(HttpStatus.BAD_REQUEST, "EMPTY_REQUEST", "Say what the PDF should be about.");
        }
        if (request.length() > 1500) request = request.substring(0, 1500);
        if (!llm.isConfigured()) {
            throw new NexusException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED", "The AI is not set up on the server.");
        }
        String prompt = "Today's date: " + LocalDate.now() + "\nWrite this document: " + request;
        String markdown;
        try {
            markdown = llm.generateLong(SYSTEM, prompt, 0.4).text().strip();
        } catch (NexusException e) {
            throw e;
        } catch (Exception e) {
            log.warn("PDF writing failed", e);
            throw new NexusException(HttpStatus.BAD_GATEWAY, "PDF_WRITE_FAILED", "The AI could not write the document. Please try again.");
        }
        markdown = markdown.replaceAll("(?s)^```(?:markdown|md)?\\s*", "").replaceAll("(?s)\\s*```\\s*$", "").strip();
        if (markdown.isEmpty()) {
            throw new NexusException(HttpStatus.BAD_GATEWAY, "PDF_WRITE_FAILED", "The AI returned an empty document. Please try again.");
        }
        String title = markdown.lines().filter(l -> l.startsWith("# ")).findFirst()
                .map(l -> l.substring(2).strip()).orElse(request);
        return Map.of("title", title, "markdown", markdown);
    }
}
