package com.nexus.document;

import com.nexus.entity.FileType;
import com.nexus.exception.DocumentProcessingException;
import com.nexus.exception.UnsupportedDocumentTypeException;
import org.apache.tika.exception.EncryptedDocumentException;
import org.apache.tika.exception.TikaException;
import org.apache.tika.io.TikaInputStream;
import org.apache.tika.metadata.Metadata;
import org.apache.tika.metadata.TikaCoreProperties;
import org.apache.tika.mime.MediaType;
import org.apache.tika.parser.AutoDetectParser;
import org.apache.tika.parser.ParseContext;
import org.apache.tika.sax.BodyContentHandler;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.xml.sax.SAXException;

import java.io.IOException;
import java.util.LinkedHashMap;
import java.util.Map;

/** Detects file formats and extracts plain text + metadata with Apache Tika. */
@Service
public class TextExtractionService {

    private static final Logger log = LoggerFactory.getLogger(TextExtractionService.class);

    /** Tika metadata keys worth showing to users, with display labels. */
    private static final Map<String, String> METADATA_KEYS = new LinkedHashMap<>();

    static {
        METADATA_KEYS.put("dc:creator", "author");
        METADATA_KEYS.put("dcterms:created", "created");
        METADATA_KEYS.put("dcterms:modified", "modified");
        METADATA_KEYS.put("xmpTPg:NPages", "pages");
        METADATA_KEYS.put("meta:page-count", "pages");
        METADATA_KEYS.put("meta:word-count", "wordCount");
        METADATA_KEYS.put("dc:language", "language");
        METADATA_KEYS.put("pdf:PDFVersion", "pdfVersion");
        METADATA_KEYS.put("pdf:producer", "producer");
        METADATA_KEYS.put("Application-Name", "application");
        METADATA_KEYS.put("Content-Encoding", "encoding");
    }

    private final AutoDetectParser parser = new AutoDetectParser();

    /** Detects the media type from the file's bytes (with the filename as a hint). */
    public String detect(byte[] bytes, String filename) {
        Metadata metadata = new Metadata();
        metadata.set(TikaCoreProperties.RESOURCE_NAME_KEY, filename);
        try (TikaInputStream in = TikaInputStream.get(bytes)) {
            MediaType type = parser.getDetector().detect(in, metadata);
            return type.toString();
        } catch (IOException e) {
            throw new DocumentProcessingException("Could not inspect file " + filename + ".", e);
        }
    }

    /** Verifies that the bytes really are the format the extension claims. */
    public String verifyType(byte[] bytes, String filename, FileType expected) {
        String detected = detect(bytes, filename);
        if (!expected.acceptsDetectedType(detected)) {
            throw new UnsupportedDocumentTypeException("File '" + filename + "' has a ." + expected.extension()
                    + " extension but its content looks like " + detected + ".");
        }
        return detected;
    }

    public ExtractedText extract(byte[] bytes, String filename) {
        Metadata metadata = new Metadata();
        metadata.set(TikaCoreProperties.RESOURCE_NAME_KEY, filename);
        BodyContentHandler handler = new BodyContentHandler(-1);
        try (TikaInputStream in = TikaInputStream.get(bytes)) {
            parser.parse(in, handler, metadata, new ParseContext());
        } catch (EncryptedDocumentException e) {
            throw new DocumentProcessingException("'" + filename + "' is password-protected and cannot be indexed.", e);
        } catch (IOException | SAXException | TikaException e) {
            log.warn("Extraction failed for {}: {}", filename, e.toString());
            throw new DocumentProcessingException("Could not extract text from '" + filename + "': " + rootMessage(e), e);
        }

        String text = clean(handler.toString());
        Map<String, String> selected = new LinkedHashMap<>();
        METADATA_KEYS.forEach((key, label) -> {
            String value = metadata.get(key);
            if (value != null && !value.isBlank() && !selected.containsKey(label)) {
                selected.put(label, value.strip());
            }
        });
        selected.put("characters", String.valueOf(text.length()));
        selected.put("lines", String.valueOf(text.isEmpty() ? 0 : text.split("\n", -1).length));

        String title = metadata.get(TikaCoreProperties.TITLE);
        String contentType = metadata.get(Metadata.CONTENT_TYPE);
        return new ExtractedText(text, usableTitle(title), contentType, selected);
    }

    /** Normalizes line endings, strips control characters and collapses runs of blank lines. */
    static String clean(String raw) {
        if (raw == null) return "";
        String text = raw.replace("\r\n", "\n").replace('\r', '\n')
                .replace('\u0000', ' ')
                .replaceAll("[\\p{Cc}&&[^\\n\\t]]", " ")
                .replaceAll("[ \\t\\x0B\\f]+\\n", "\n")
                .replaceAll("\\n{3,}", "\n\n");
        return text.strip();
    }

    private static String usableTitle(String title) {
        if (title == null) return null;
        String t = title.strip();
        if (t.length() < 3 || t.length() > 200) return null;
        if (t.startsWith("Microsoft Word -") || t.equalsIgnoreCase("untitled")) return null;
        return t;
    }

    private static String rootMessage(Throwable e) {
        Throwable root = e;
        while (root.getCause() != null && root.getCause() != root) root = root.getCause();
        return root.getMessage() == null ? root.getClass().getSimpleName() : root.getMessage();
    }
}
