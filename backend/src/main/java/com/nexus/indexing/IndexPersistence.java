package com.nexus.indexing;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.stereotype.Component;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Reads and writes the persistent inverted index ({@code index_entries}) with batched JDBC,
 * which is far faster than one JPA insert per posting for large documents.
 * Must be called inside a transaction managed by the caller.
 */
@Component
public class IndexPersistence {

    private static final int BATCH_SIZE = 1000;

    private static final String LOAD_SQL = """
            SELECT e.document_id, e.term, e.term_frequency, e.positions
            FROM index_entries e
            JOIN documents d ON d.id = e.document_id
            WHERE d.status = 'INDEXED'
            ORDER BY e.document_id
            """;

    private final JdbcTemplate jdbc;
    /** Separate template with a fetch size so loading streams rows instead of buffering them all. */
    private final JdbcTemplate streamingJdbc;

    public IndexPersistence(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
        this.streamingJdbc = new JdbcTemplate(jdbc.getDataSource());
        this.streamingJdbc.setFetchSize(5000);
    }

    public void replaceEntries(long documentId, ProcessedDocument document) {
        deleteEntries(documentId);
        List<Map.Entry<String, List<Integer>>> rows = new ArrayList<>(document.positions().entrySet());
        jdbc.batchUpdate(
                "INSERT INTO index_entries (term, document_id, term_frequency, positions) VALUES (?, ?, ?, ?)",
                rows, BATCH_SIZE, (ps, row) -> {
                    ps.setString(1, row.getKey());
                    ps.setLong(2, documentId);
                    ps.setInt(3, row.getValue().size());
                    ps.setString(4, encodePositions(row.getValue()));
                });
    }

    public void deleteEntries(long documentId) {
        jdbc.update("DELETE FROM index_entries WHERE document_id = ?", documentId);
    }

    /**
     * Streams every posting of INDEXED documents into {@code target}.
     *
     * @param documentLengths document id -> token count (documents absent from this map are skipped)
     * @return number of postings loaded
     */
    public long loadInto(InvertedIndex target, Map<Long, Integer> documentLengths) {
        LoadState state = new LoadState();
        streamingJdbc.query(LOAD_SQL, (RowCallbackHandler) rs -> {
            long docId = rs.getLong(1);
            if (docId != state.documentId) {
                flush(target, state, documentLengths);
                state.documentId = docId;
                state.postings = new HashMap<>();
            }
            state.postings.put(rs.getString(2), new Posting(docId, rs.getInt(3), decodePositions(rs.getString(4))));
            state.loaded++;
        });
        flush(target, state, documentLengths);
        return state.loaded;
    }

    private static void flush(InvertedIndex target, LoadState state, Map<Long, Integer> lengths) {
        if (state.documentId < 0 || state.postings.isEmpty()) return;
        Integer length = lengths.get(state.documentId);
        if (length == null) return;
        target.addPostings(state.documentId, length, state.postings);
    }

    private static final class LoadState {
        long documentId = -1;
        Map<String, Posting> postings = new HashMap<>();
        long loaded;
    }

    static String encodePositions(List<Integer> positions) {
        StringBuilder sb = new StringBuilder(positions.size() * 4);
        for (int i = 0; i < positions.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append(positions.get(i));
        }
        return sb.toString();
    }

    static int[] decodePositions(String encoded) {
        if (encoded == null || encoded.isEmpty()) return new int[0];
        String[] parts = encoded.split(",");
        int[] result = new int[parts.length];
        for (int i = 0; i < parts.length; i++) result[i] = Integer.parseInt(parts[i]);
        return result;
    }
}
