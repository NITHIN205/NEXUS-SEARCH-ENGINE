-- Conversational AI: saved conversations and their messages.
-- owner_key is "u:<user id>" for signed-in users, or "c:<random browser id>" for anonymous visitors.
CREATE TABLE chat_conversations (
    id          UUID PRIMARY KEY,
    owner_key   VARCHAR(80)  NOT NULL,
    title       VARCHAR(200) NOT NULL,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX idx_chat_conversations_owner ON chat_conversations (owner_key, updated_at DESC);

CREATE TABLE chat_messages (
    id               BIGSERIAL PRIMARY KEY,
    conversation_id  UUID        NOT NULL REFERENCES chat_conversations (id) ON DELETE CASCADE,
    role             VARCHAR(16) NOT NULL,
    content          TEXT        NOT NULL,
    sources          TEXT,
    meta             TEXT,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_chat_messages_conversation ON chat_messages (conversation_id, id);
