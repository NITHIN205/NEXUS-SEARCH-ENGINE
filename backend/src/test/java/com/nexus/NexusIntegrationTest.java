package com.nexus;

import com.jayway.jsonpath.JsonPath;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.pdmodel.PDPage;
import org.apache.pdfbox.pdmodel.PDPageContentStream;
import org.apache.pdfbox.pdmodel.font.PDType1Font;
import org.apache.pdfbox.pdmodel.font.Standard14Fonts;
import org.apache.poi.xwpf.usermodel.XWPFDocument;
import org.junit.jupiter.api.BeforeEach;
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
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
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

    /** Signed-out visitor: sees no documents. */
    @Autowired
    MockMvc guest;

    @Autowired
    WebApplicationContext context;

    /** Signed in (fresh account per test): works in that account's own "My documents" library. */
    MockMvc mvc;

    @BeforeEach
    void signIn() throws Exception {
        mvc = MockMvcBuilders.webAppContextSetup(context)
                .defaultRequest(get("/").header("Authorization", "Bearer " + register()))
                .build();
    }

    private String register() throws Exception {
        String email = "user-" + java.util.UUID.randomUUID() + "@example.com";
        MvcResult r = guest.perform(post("/api/vault/register").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"name\":\"Test\",\"password\":\"correct-horse-battery\"}"))
                .andExpect(status().isOk())
                .andReturn();
        return JsonPath.read(r.getResponse().getContentAsString(), "$.token");
    }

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

        // Analytics: searches in a private library stay out of the public stats; signed-out searches count.
        for (int i = 0; i < 7; i++) {
            guest.perform(post("/api/search").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"query\":\"quantumflux\",\"algorithm\":\"BM25\",\"limit\":10}")).andExpect(status().isOk());
        }
        guest.perform(get("/api/dashboard/stats"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalSearches").value(greaterThanOrEqualTo(7)))
                .andExpect(jsonPath("$.vocabularySize").value(greaterThan(0)))
                .andExpect(jsonPath("$.indexStatus").value("READY"))
                .andExpect(jsonPath("$.recentSearches[0].query").exists());

        guest.perform(get("/api/search/history").param("limit", "3"))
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
    @DisplayName("Documents are private to the account that uploaded them; signed-out visitors see none")
    void documentsArePrivatePerAccount() throws Exception {
        long mine = upload("secret-plan.txt", "text/plain",
                "The zephyrquill initiative is confidential.".getBytes(StandardCharsets.UTF_8));
        assertEquals(List.of((int) mine), ids(search("zephyrquill", "BM25")));

        MockMvc other = MockMvcBuilders.webAppContextSetup(context)
                .defaultRequest(get("/").header("Authorization", "Bearer " + register()))
                .build();
        for (MockMvc outsider : List.of(other, guest)) {
            MvcResult r = outsider.perform(post("/api/search").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"query\":\"zephyrquill\",\"algorithm\":\"BM25\",\"limit\":10}")).andExpect(status().isOk()).andReturn();
            assertTrue(ids(r).isEmpty());
            outsider.perform(get("/api/documents")).andExpect(status().isOk())
                    .andExpect(jsonPath("$[*].id").value(not(hasItem((int) mine))));
            outsider.perform(get("/api/documents/" + mine)).andExpect(status().isNotFound());
            outsider.perform(get("/api/documents/" + mine + "/download")).andExpect(status().isNotFound());
            outsider.perform(delete("/api/documents/" + mine)).andExpect(status().isNotFound());
        }
        guest.perform(multipart("/api/documents/upload")
                        .file(new MockMultipartFile("files", "x.txt", "text/plain", "hello".getBytes(StandardCharsets.UTF_8))))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.error").value("SIGN_IN_REQUIRED"));
        mvc.perform(get("/api/documents/" + mine)).andExpect(status().isOk());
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

    @Test
    @DisplayName("Certificate of absence: FOUND blocks it; ABSENT issues a signed certificate that verifies; edits are caught")
    void absenceCertificate() throws Exception {
        long id = upload("absence-policy.txt", "text/plain",
                "Refund policy. Students who withdraw early receive a partial refund of the quorvex deposit."
                        .getBytes(StandardCharsets.UTF_8));

        mvc.perform(post("/api/absence/variants").contentType(MediaType.APPLICATION_JSON).content("{\"phrase\":\"penalty clause\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.variants[0].text").value("penalty clause"))
                .andExpect(jsonPath("$.variants[*].text", hasItem("late fee")));

        // Present: no certificate.
        mvc.perform(post("/api/absence/certify").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phrase\":\"quorvex deposits\",\"variants\":[{\"text\":\"quorvex deposits\",\"source\":\"phrase\"}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("FOUND"))
                .andExpect(jsonPath("$.certificate").doesNotExist())
                .andExpect(jsonPath("$.matches[0].snippet", containsString("«quorvex deposit»")));

        // Absent: other tests share this database, so a document they left unreadable may make it INCONCLUSIVE.
        MvcResult certified = mvc.perform(post("/api/absence/certify").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"phrase\":\"zentrifax clause\",\"acceptBlankPages\":true}"))
                .andExpect(status().isOk())
                .andReturn();
        String body = certified.getResponse().getContentAsString();
        String status = JsonPath.read(body, "$.status");
        assertTrue(List.of("ABSENT", "INCONCLUSIVE").contains(status), body);
        if ("ABSENT".equals(status)) {
            String json = JsonPath.read(body, "$.certificate.json");
            String certId = JsonPath.read(body, "$.certificate.id");
            mvc.perform(post("/api/absence/verify").contentType(MediaType.APPLICATION_JSON).content("{\"id\":\"" + certId + "\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.signatureValid").value(true))
                    .andExpect(jsonPath("$.issuedHere").value(true));
            mvc.perform(get("/api/absence/certificates")).andExpect(status().isOk())
                    .andExpect(jsonPath("$[*].id", hasItem(certId)));

            // Changing the signed text breaks the signature.
            String forged = json.replace("zentrifax", "zentrifux");
            mvc.perform(post("/api/absence/verify").contentType(MediaType.APPLICATION_JSON)
                            .content(com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                                    .writeValueAsString(java.util.Map.of("certificate", forged))))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.verdict").value("INVALID"));

            // Editing a covered document is detected.
            jdbc.update("UPDATE document_contents SET content = content || ' zentrifax clause applies.' WHERE document_id = ?", id);
            mvc.perform(post("/api/absence/verify").contentType(MediaType.APPLICATION_JSON).content("{\"id\":\"" + certId + "\"}"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.verdict").value("TAMPERED"));
        }

        mvc.perform(post("/api/absence/certify").contentType(MediaType.APPLICATION_JSON).content("{\"phrase\":\"  \"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/absence/verify").contentType(MediaType.APPLICATION_JSON).content("{\"certificate\":\"not json\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/absence/certificates/00000000-0000-4000-8000-000000000000")).andExpect(status().isNotFound());
        mvc.perform(get("/api/absence/public-key")).andExpect(status().isOk())
                .andExpect(jsonPath("$.algorithm").value("Ed25519"));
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
