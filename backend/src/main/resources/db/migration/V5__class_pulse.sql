-- Class pulse: anonymous, noise-protected struggle counts per class. Only a hash of the class code is stored;
-- no user, device, question or document is recorded.
CREATE TABLE class_pulse_meta (
    code_hash  CHAR(64)    PRIMARY KEY,
    reports    BIGINT      NOT NULL DEFAULT 0,
    slots      BIGINT      NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE class_pulse_topics (
    code_hash CHAR(64)    NOT NULL REFERENCES class_pulse_meta (code_hash) ON DELETE CASCADE,
    topic     VARCHAR(40) NOT NULL,
    reports   BIGINT      NOT NULL DEFAULT 0,
    PRIMARY KEY (code_hash, topic)
);
