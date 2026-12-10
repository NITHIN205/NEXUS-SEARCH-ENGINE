package com.nexus.chat;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Repository;

import java.sql.PreparedStatement;
import java.sql.Statement;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** Saved conversations and messages (JDBC, table chat_conversations / chat_messages). */
@Repository
public class ChatStore {

    public record Conversation(UUID id, String ownerKey, String title, Instant createdAt, Instant updatedAt, int messages) {
    }

    public record Message(long id, String role, String content, String sources, String meta, Instant createdAt) {
    }

    private final JdbcTemplate jdbc;

    public ChatStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public Conversation create(String ownerKey, String title) {
        UUID id = UUID.randomUUID();
        jdbc.update("INSERT INTO chat_conversations (id, owner_key, title) VALUES (?, ?, ?)", id, ownerKey, title);
        return find(id, ownerKey).orElseThrow();
    }

    public Optional<Conversation> find(UUID id, String ownerKey) {
        return jdbc.query("""
                        SELECT c.id, c.owner_key, c.title, c.created_at, c.updated_at,
                               (SELECT count(*) FROM chat_messages m WHERE m.conversation_id = c.id) AS n
                        FROM chat_conversations c WHERE c.id = ? AND c.owner_key = ?""",
                (rs, i) -> new Conversation(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3),
                        rs.getTimestamp(4).toInstant(), rs.getTimestamp(5).toInstant(), rs.getInt(6)), id, ownerKey).stream().findFirst();
    }

    public List<Conversation> list(String ownerKey, int limit) {
        return jdbc.query("""
                        SELECT c.id, c.owner_key, c.title, c.created_at, c.updated_at,
                               (SELECT count(*) FROM chat_messages m WHERE m.conversation_id = c.id) AS n
                        FROM chat_conversations c WHERE c.owner_key = ? ORDER BY c.updated_at DESC LIMIT ?""",
                (rs, i) -> new Conversation(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3),
                        rs.getTimestamp(4).toInstant(), rs.getTimestamp(5).toInstant(), rs.getInt(6)), ownerKey, limit);
    }

    public List<Message> messages(UUID conversationId) {
        return jdbc.query("SELECT id, role, content, sources, meta, created_at FROM chat_messages WHERE conversation_id = ? ORDER BY id",
                (rs, i) -> new Message(rs.getLong(1), rs.getString(2), rs.getString(3), rs.getString(4), rs.getString(5),
                        rs.getTimestamp(6).toInstant()), conversationId);
    }

    public long addMessage(UUID conversationId, String role, String content, String sources, String meta) {
        GeneratedKeyHolder keys = new GeneratedKeyHolder();
        jdbc.update(con -> {
            PreparedStatement ps = con.prepareStatement(
                    "INSERT INTO chat_messages (conversation_id, role, content, sources, meta) VALUES (?, ?, ?, ?, ?)",
                    Statement.RETURN_GENERATED_KEYS);
            ps.setObject(1, conversationId);
            ps.setString(2, role);
            ps.setString(3, content);
            ps.setString(4, sources);
            ps.setString(5, meta);
            return ps;
        }, keys);
        jdbc.update("UPDATE chat_conversations SET updated_at = now() WHERE id = ?", conversationId);
        Object id = keys.getKeys() == null ? null : keys.getKeys().get("id");
        return id instanceof Number n ? n.longValue() : 0L;
    }

    /** Removes every message after the given one (used by "regenerate"). */
    public void deleteAfter(UUID conversationId, long messageId) {
        jdbc.update("DELETE FROM chat_messages WHERE conversation_id = ? AND id > ?", conversationId, messageId);
    }

    public boolean delete(UUID id, String ownerKey) {
        return jdbc.update("DELETE FROM chat_conversations WHERE id = ? AND owner_key = ?", id, ownerKey) > 0;
    }

    public void rename(UUID id, String ownerKey, String title) {
        jdbc.update("UPDATE chat_conversations SET title = ? WHERE id = ? AND owner_key = ?", title, id, ownerKey);
    }
}
