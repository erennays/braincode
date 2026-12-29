CREATE TABLE IF NOT EXISTS comparisons(
    id TEXT PRIMARY KEY,
    parent INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    ask INTEGER NOT NULL,
    started INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE TABLE IF NOT EXISTS comparison_runs(
    chat INTEGER PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
    comparison TEXT NOT NULL REFERENCES comparisons(id) ON DELETE CASCADE,
    model TEXT NOT NULL,
    effort TEXT,
    message INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    ended INTEGER,
    error TEXT DEFAULT 'paused',
    cleaned INTEGER NOT NULL DEFAULT 0
);
