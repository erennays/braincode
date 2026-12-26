CREATE TABLE IF NOT EXISTS agent_usage (
    id INTEGER PRIMARY KEY,
    message INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    provider TEXT NOT NULL,
    model TEXT,
    input INTEGER NOT NULL,
    cached INTEGER NOT NULL,
    output INTEGER NOT NULL,
    created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX IF NOT EXISTS usage_message ON agent_usage(message);
CREATE INDEX IF NOT EXISTS usage_created ON agent_usage(created);
CREATE TABLE IF NOT EXISTS agent_limits (
    provider TEXT NOT NULL,
    key TEXT NOT NULL,
    name TEXT,
    minutes INTEGER,
    used REAL,
    resets INTEGER,
    status TEXT,
    updated INTEGER NOT NULL DEFAULT (unixepoch()),
    PRIMARY KEY (provider, key)
);
