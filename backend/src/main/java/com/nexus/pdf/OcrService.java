package com.nexus.pdf;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.io.IOUtils;
import org.apache.pdfbox.pdmodel.common.PDRectangle;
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
    private static final float MAX_DPI = 170f;
    /** Longest side of the rendered page in pixels; caps memory for oversized pages. */
    private static final float MAX_PIXELS = 1800f;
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

    private volatile Boolean pdftoppm;

    /** True when poppler's pdftoppm is installed (renders pages outside the Java heap). */
    boolean pdftoppmAvailable() {
        Boolean a = pdftoppm;
        if (a == null) {
            try {
                Process p = new ProcessBuilder("pdftoppm", "-v").redirectErrorStream(true).start();
                p.getInputStream().readAllBytes();
                a = p.waitFor(10, TimeUnit.SECONDS);
            } catch (IOException e) {
                a = false;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                a = false;
            }
            pdftoppm = a;
        }
        return a;
    }

    /**
     * OCRs the given 1-based pages of a PDF file. Pages are rendered by pdftoppm and read by tesseract,
     * both separate processes, so page images never occupy the Java heap.
     */
    public Map<Integer, String> ocrPages(Path pdfFile, List<Integer> pages) throws IOException {
        if (!pdftoppmAvailable()) {
            return ocrPages(Files.readAllBytes(pdfFile), pages);
        }
        Map<Integer, String> out = new LinkedHashMap<>();
        Path dir = Files.createTempDirectory("nexus-ocr-");
        try {
            for (int page : pages) {
                Path prefix = dir.resolve("p" + page);
                List<String> cmd = new java.util.ArrayList<>();
                if (niceAvailable()) cmd.addAll(List.of("nice", "-n", "19"));
                cmd.addAll(List.of("pdftoppm", "-f", String.valueOf(page), "-l", String.valueOf(page),
                        "-r", String.valueOf((int) MAX_DPI), "-scale-to", String.valueOf((int) MAX_PIXELS),
                        "-gray", "-png", "-singlefile", pdfFile.toString(), prefix.toString()));
                Process p = new ProcessBuilder(cmd).redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
                try {
                    if (!p.waitFor(PAGE_TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                        p.destroyForcibly();
                        throw new IOException("Rendering page " + page + " timed out");
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new IOException("OCR interrupted", e);
                }
                Path png = Path.of(prefix + ".png");
                if (!Files.exists(png)) {
                    out.put(page, "");
                    continue;
                }
                try {
                    out.put(page, PdfPageExtractor.clean(recogniseFile(png)));
                } finally {
                    Files.deleteIfExists(png);
                }
                pause();
            }
        } finally {
            try (var files = Files.list(dir)) {
                files.forEach(f -> f.toFile().delete());
            }
            Files.deleteIfExists(dir);
        }
        return out;
    }

    /** OCRs the given 1-based pages; returns page number to recognised text (blank text is kept as ""). */
    public Map<Integer, String> ocrPages(byte[] pdf, List<Integer> pages) throws IOException {
        Map<Integer, String> out = new LinkedHashMap<>();
        try (PDDocument document = Loader.loadPDF(pdf, null, null, null, IOUtils.createTempFileOnlyStreamCache())) {
            PDFRenderer renderer = new PDFRenderer(document);
            renderer.setSubsamplingAllowed(true); // decode large scanned images at reduced size
            for (int page : pages) {
                if (page < 1 || page > document.getNumberOfPages()) {
                    continue;
                }
                PDRectangle box = document.getPage(page - 1).getCropBox();
                float longestPoints = Math.max(box.getWidth(), box.getHeight());
                float dpi = Math.min(MAX_DPI, MAX_PIXELS * 72f / Math.max(longestPoints, 1f));
                BufferedImage image = renderer.renderImageWithDPI(page - 1, dpi, ImageType.GRAY);
                String text = recognise(image);
                image.flush();
                out.put(page, PdfPageExtractor.clean(text));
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
        try {
            ImageIO.write(image, "png", png.toFile());
            return recogniseFile(png);
        } finally {
            Files.deleteIfExists(png);
        }
    }

    private String recogniseFile(Path png) throws IOException {
        Path outBase = Path.of(png.toString().replaceFirst("\\.png$", "") + "-ocr");
        Path txt = Path.of(outBase + ".txt");
        try {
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
            Files.deleteIfExists(txt);
        }
    }
}
