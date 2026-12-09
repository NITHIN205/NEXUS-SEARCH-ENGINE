package com.nexus.pdf;

import com.nexus.exception.DocumentProcessingException;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.IOUtils;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.encryption.InvalidPasswordException;
import org.apache.pdfbox.text.PDFTextStripper;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/** Extracts the text layer of a PDF page by page, keeping the real page numbers (1-based). */
@Component
public class PdfPageExtractor {

    /** A page whose text layer has fewer meaningful characters than this is treated as scanned. */
    static final int MIN_TEXT_CHARS = 25;

    public record PageText(int pageNumber, String text, boolean needsOcr) {
    }

    public List<PageText> extract(byte[] pdf) {
        // Temp-file stream cache keeps large PDFs out of the (small) Java heap.
        try (PDDocument document = Loader.loadPDF(pdf, null, null, null, IOUtils.createTempFileOnlyStreamCache())) {
            int pages = document.getNumberOfPages();
            PDFTextStripper stripper = new PDFTextStripper();
            stripper.setSortByPosition(true);
            stripper.setAddMoreFormatting(true);
            List<PageText> out = new ArrayList<>(pages);
            for (int p = 1; p <= pages; p++) {
                stripper.setStartPage(p);
                stripper.setEndPage(p);
                String text = clean(stripper.getText(document));
                out.add(new PageText(p, text, meaningfulChars(text) < MIN_TEXT_CHARS));
            }
            return out;
        } catch (InvalidPasswordException e) {
            throw new DocumentProcessingException("The PDF is password-protected and cannot be read.", e);
        } catch (IOException e) {
            throw new DocumentProcessingException("Could not read the PDF pages: " + e.getMessage(), e);
        }
    }

    static int meaningfulChars(String text) {
        int n = 0;
        for (int i = 0; i < text.length(); i++) {
            if (Character.isLetterOrDigit(text.charAt(i))) {
                n++;
            }
        }
        return n;
    }

    static String clean(String raw) {
        if (raw == null) {
            return "";
        }
        return raw.replace("\r\n", "\n").replace('\r', '\n')
                .replace('\u0000', ' ')
                .replaceAll("[\\p{Cc}&&[^\\n\\t]]", " ")
                .replaceAll("[ \\t\\x0B\\f]+\\n", "\n")
                .replaceAll("\\n{3,}", "\n\n")
                .strip();
    }
}
