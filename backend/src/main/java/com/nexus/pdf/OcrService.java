package com.nexus.pdf;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.rendering.ImageType;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;

/**
 * OCR for scanned PDF pages: renders the page with PDFBox and reads it with the Tesseract command-line
 * tool (installed in the Docker image). Pages are processed one at a time to keep memory low.
 */
@Component
public class OcrService {

    private static final Logger log = LoggerFactory.getLogger(OcrService.class);
    private static final int DPI = 220;
    private static final long PAGE_TIMEOUT_SECONDS = 120;

    private volatile Boolean available;

    /** True when the tesseract binary can be run on this machine. */
    public boolean isAvailable() {
        Boolean a = available;
        if (a == null) {
            try {
                Process p = new ProcessBuilder("tesseract", "--version").redirectErrorStream(true).start();
                p.getInputStream().readAllBytes();
                a = p.waitFor(20, TimeUnit.SECONDS) && p.exitValue() == 0;
            } catch (IOException e) {
                a = false;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                a = false;
            }
            available = a;
            log.info("Tesseract OCR {}", a ? "available" : "not available (scanned PDF pages cannot be read)");
        }
        return a;
    }

    /** OCRs the given 1-based pages; returns page number to recognised text (blank text is kept as ""). */
    public Map<Integer, String> ocrPages(byte[] pdf, List<Integer> pages) throws IOException {
        Map<Integer, String> out = new LinkedHashMap<>();
        try (PDDocument document = Loader.loadPDF(pdf)) {
            PDFRenderer renderer = new PDFRenderer(document);
            for (int page : pages) {
                if (page < 1 || page > document.getNumberOfPages()) {
                    continue;
                }
                BufferedImage image = renderer.renderImageWithDPI(page - 1, DPI, ImageType.GRAY);
                out.put(page, PdfPageExtractor.clean(recognise(image)));
                pause(); // leave CPU time for searches between pages
            }
        }
        return out;
    }

    private volatile Boolean nice;

    private boolean niceAvailable() {
        Boolean n = nice;
        if (n == null) {
            try {
                Process p = new ProcessBuilder("nice", "-n", "19", "true").redirectErrorStream(true).start();
                p.getInputStream().readAllBytes();
                n = p.waitFor(10, TimeUnit.SECONDS) && p.exitValue() == 0;
            } catch (IOException e) {
                n = false;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                n = false;
            }
            nice = n;
        }
        return n;
    }

    private static void pause() {
        try {
            Thread.sleep(250);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    private String recognise(BufferedImage image) throws IOException {
        Path png = Files.createTempFile("nexus-ocr-", ".png");
        Path outBase = Path.of(png.toString().replaceFirst("\\.png$", ""));
        Path txt = Path.of(outBase + ".txt");
        try {
            ImageIO.write(image, "png", png.toFile());
            // Output goes to a file (not a pipe) so a stuck process can always be timed out.
            List<String> cmd = new java.util.ArrayList<>();
            if (niceAvailable()) {
                // Lowest CPU priority so searches stay fast while scanned PDFs are being read.
                cmd.addAll(List.of("nice", "-n", "19"));
            }
            cmd.addAll(List.of("tesseract", png.toString(), outBase.toString(), "-l", "eng", "--psm", "3"));
            ProcessBuilder pb = new ProcessBuilder(cmd)
                    .redirectErrorStream(true)
                    .redirectOutput(ProcessBuilder.Redirect.DISCARD);
            pb.environment().put("OMP_THREAD_LIMIT", "1");
            Process p = pb.start();
            if (!p.waitFor(PAGE_TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                p.destroyForcibly();
                throw new IOException("OCR timed out");
            }
            if (p.exitValue() != 0) {
                throw new IOException("tesseract exited with code " + p.exitValue());
            }
            return Files.exists(txt) ? Files.readString(txt, StandardCharsets.UTF_8) : "";
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("OCR interrupted", e);
        } finally {
            Files.deleteIfExists(png);
            Files.deleteIfExists(txt);
        }
    }
}
