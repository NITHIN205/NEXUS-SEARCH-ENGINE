package com.nexus;

import com.jayway.jsonpath.JsonPath;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.greaterThan;
import static org.hamcrest.Matchers.greaterThanOrEqualTo;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.not;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * End-to-end tests against a real PostgreSQL (Testcontainers): Flyway migrations, upload of
 * TXT/PDF/DOCX through Tika, indexing, BM25 and TF-IDF search, deletion, rebuild and analytics.
 * Requires Docker.
 */
@Testcontainers
@SpringBootTest(properties = "nexus.storage.directory=target/test-uploads")
@AutoConfigureMockMvc
class NexusIntegrationTest {

    @Container
    @ServiceConnection
    static PostgreSQLContainer<?> postgres = new PostgreSQLContainer<>("postgres:16-alpine");

    @Autowired
    MockMvc mvc;

    @Autowired
    JdbcTemplate jdbc;

    private long upload(String name, String contentType, byte[] bytes) throws Exception {
        MvcResult result = mvc.perform(multipart("/api/documents/upload")
                        .file(new MockMultipartFile("files", name, contentType, bytes)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.results[0].document.status").value("INDEXED"))
                .andReturn();
        Number id = JsonPath.read(result.getResponse().getContentAsString(), "$.results[0].document.id");
        return id.longValue();
    }

    private MvcResult search(String query, String algorithm) throws Exception {
        String body = "{\"query\":\"" + query + "\",\"algorithm\":\"" + algorithm + "\",\"limit\":10}";
        return mvc.perform(post("/api/search").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andReturn();
    }

    private static List<Integer> ids(MvcResult result) throws Exception {
        return JsonPath.read(result.getResponse().getContentAsString(), "$.results[*].documentId");
    }

    @Test
    @DisplayName("Full lifecycle: upload, index, BM25/TF-IDF search, delete, rebuild, analytics")
    void lifecycle() throws Exception {
        long raft = upload("raft-notes.txt", "text/plain", ("""
                Raft is a consensus algorithm for managing a replicated log. A leader is elected and
                replicates log entries to followers. A write commits once a quorum of followers has
                acknowledged it. Quorum replication keeps the zorblax cluster consistent.""").getBytes(StandardCharsets.UTF_8));
        long cooking = upload("pasta.txt", "text/plain",
                "Boil the pasta in salted water and finish it with a quick tomato sauce.".getBytes(StandardCharsets.UTF_8));
        long gossip = upload("gossip.txt", "text/plain",
                "Gossip protocols spread membership updates; replication is eventual rather than quorum based."
                        .getBytes(StandardCharsets.UTF_8));
        long pdf = upload("flux-capacitor.pdf", "application/pdf", pdf("The quantumflux capacitor stores temporal charge."));
        long docx = upload("lexicon.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                docx("The xylograph lexicon documents rare printing terms."));

        // Postings were persisted.
        Integer postings = jdbc.queryForObject("SELECT count(*) FROM index_entries WHERE document_id = ?", Integer.class, raft);
        assertTrue(postings != null && postings > 5);

        // BM25: the Raft notes mention both terms repeatedly and must rank first; pasta must not match.
        MvcResult bm25 = search("Quorum replication", "BM25");
        List<Integer> bm25Ids = ids(bm25);
        assertEquals(raft, bm25Ids.get(0).longValue());
        assertTrue(bm25Ids.contains((int) gossip));
        assertTrue(!bm25Ids.contains((int) cooking));
        mvc.perform(post("/api/search").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"query\":\"quorum replication\",\"algorithm\":\"BM25\",\"limit\":10}"))
                .andExpect(jsonPath("$.algorithm").value("BM25"))
                .andExpect(jsonPath("$.totalResults").value(2))
                .andExpect(jsonPath("$.results[0].score").value(greaterThan(0.0)))
                .andExpect(jsonPath("$.results[0].snippet").value(containsString("quorum")))
                .andExpect(jsonPath("$.results[0].matchingTerms").value(hasItem("quorum")))
                .andExpect(jsonPath("$.queryTerms[0]").value("quorum"));

        // TF-IDF returns the same candidate set with its own scores.
        MvcResult tfidf = search("quorum replication", "TF-IDF");
        assertEquals(raft, ids(tfidf).get(0).longValue());
        assertEquals("TF-IDF", JsonPath.read(tfidf.getResponse().getContentAsString(), "$.algorithm"));

        // PDF and DOCX text was extracted by Tika and is searchable.
        assertEquals(List.of((int) pdf), ids(search("quantumflux", "BM25")));
        assertEquals(List.of((int) docx), ids(search("xylograph", "TF-IDF")));

        // Details endpoint shows metadata and top terms.
        mvc.perform(get("/api/documents/" + raft))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.inIndex").value(true))
                .andExpect(jsonPath("$.topTerms[0].term").exists());

        // Delete removes the document from the index, the database and the listing.
        mvc.perform(delete("/api/documents/" + raft)).andExpect(status().isNoContent());
        assertTrue(!ids(search("quorum replication", "BM25")).contains((int) raft));
        mvc.perform(get("/api/documents/" + raft)).andExpect(status().isNotFound());
        Integer remaining = jdbc.queryForObject("SELECT count(*) FROM index_entries WHERE document_id = ?", Integer.class, raft);
        assertEquals(0, remaining);

        // Rebuild re-extracts stored originals and keeps everything searchable.
        mvc.perform(post("/api/documents/rebuild-index"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.documentsIndexed").value(greaterThanOrEqualTo(4)))
                .andExpect(jsonPath("$.documentsFailed").value(0));
        assertEquals(List.of((int) pdf), ids(search("quantumflux", "BM25")));
        assertTrue(!ids(search("zorblax", "BM25")).contains((int) raft));

        // Analytics recorded the searches above.
        mvc.perform(get("/api/dashboard/stats"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalSearches").value(greaterThanOrEqualTo(7)))
                .andExpect(jsonPath("$.vocabularySize").value(greaterThan(0)))
                .andExpect(jsonPath("$.indexStatus").value("READY"))
                .andExpect(jsonPath("$.recentSearches[0].query").exists());

        mvc.perform(get("/api/search/history").param("limit", "3"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(3))
                .andExpect(jsonPath("$[0].query").exists())
                .andExpect(jsonPath("$[0].algorithm").exists());

        mvc.perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"))
                .andExpect(jsonPath("$.database").value("UP"));

        mvc.perform(get("/api/documents"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[*].id").value(not(hasItem((int) raft))));
    }

    @Test
    @DisplayName("Unique phrase: upload -> found, delete -> gone")
    void uniquePhrase() throws Exception {
        long id = upload("unique-phrase.txt", "text/plain",
                "This note mentions the zephyrine quokka lattice exactly once.".getBytes(StandardCharsets.UTF_8));
        for (String algorithm : List.of("BM25", "TF-IDF")) {
            assertEquals(List.of((int) id), ids(search("zephyrine quokka lattice", algorithm)));
        }
        mvc.perform(delete("/api/documents/" + id)).andExpect(status().isNoContent());
        assertTrue(ids(search("zephyrine quokka lattice", "BM25")).isEmpty());
        assertTrue(ids(search("zephyrine quokka lattice", "TF-IDF")).isEmpty());
    }

    @Test
    @DisplayName("A document removed from the database outside the API is never returned")
    void staleIndexEntriesAreNotReturned() throws Exception {
        long id = upload("stale.txt", "text/plain",
                "Glimmerwhisk orchestration notes for the stale-row test.".getBytes(StandardCharsets.UTF_8));
        assertEquals(List.of((int) id), ids(search("glimmerwhisk", "BM25")));
        // Simulate an external change: the row disappears while the in-memory index still has postings.
        jdbc.update("DELETE FROM documents WHERE id = ?", id);
        MvcResult result = search("glimmerwhisk", "BM25");
        assertTrue(ids(result).isEmpty());
        Integer total = JsonPath.read(result.getResponse().getContentAsString(), "$.totalResults");
        assertEquals(0, total);
    }

    @Test
    @DisplayName("Rejects empty queries, unknown algorithms and bad limits")
    void searchValidation() throws Exception {
        mvc.perform(post("/api/search").contentType(MediaType.APPLICATION_JSON).content("{\"query\":\"   \"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("Search query must not be empty."));
        mvc.perform(post("/api/search").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"query\":\"x\",\"algorithm\":\"pagerank\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/search").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"query\":\"x\",\"limit\":0}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/search").contentType(MediaType.APPLICATION_JSON).content("not json"))
                .andExpect(status().isBadRequest());
    }

    @Test
    @DisplayName("Search with no matches returns an empty, successful result")
    void noMatches() throws Exception {
        mvc.perform(post("/api/search").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"query\":\"nonexistentterm qqqzzz\",\"algorithm\":\"BM25\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalResults").value(0))
                .andExpect(jsonPath("$.results").isEmpty());
    }

    @Test
    @DisplayName("Rejects unsupported formats, mislabeled files and empty files")
    void uploadValidation() throws Exception {
        mvc.perform(multipart("/api/documents/upload")
                        .file(new MockMultipartFile("files", "photo.png", "image/png", new byte[]{1, 2, 3})))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(jsonPath("$.error").value("UNSUPPORTED_DOCUMENT_TYPE"));
        mvc.perform(multipart("/api/documents/upload")
                        .file(new MockMultipartFile("files", "fake.pdf", "application/pdf",
                                "just plain text".getBytes(StandardCharsets.UTF_8))))
                .andExpect(status().isUnsupportedMediaType());
        mvc.perform(multipart("/api/documents/upload")
                        .file(new MockMultipartFile("files", "empty.txt", "text/plain", new byte[0])))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/documents/987654321")).andExpect(status().isNotFound());
        mvc.perform(delete("/api/documents/987654321")).andExpect(status().isNotFound());
    }

    private static byte[] pdf(String text) throws Exception {
        try (PDDocument document = new PDDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            PDPage page = new PDPage();
            document.addPage(page);
            try (PDPageContentStream stream = new PDPageContentStream(document, page)) {
                stream.beginText();
                stream.setFont(new PDType1Font(Standard14Fonts.FontName.HELVETICA), 12);
                stream.newLineAtOffset(72, 700);
                stream.showText(text);
                stream.endText();
            }
            document.save(out);
            return out.toByteArray();
        }
    }

    private static byte[] docx(String text) throws Exception {
        try (XWPFDocument document = new XWPFDocument(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            document.createParagraph().createRun().setText(text);
            document.write(out);
            return out.toByteArray();
        }
    }
}
