CREATE TABLE IF NOT EXISTS agent_replies (
    message INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    model TEXT,
    status TEXT NOT NULL,
    updated INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS agent_activity ON agent_replies(status, updated);
