CREATE TABLE IF NOT EXISTS checkpoints (
    message INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
    folder TEXT NOT NULL,
    head TEXT,
    state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS file_changes (
    message INTEGER NOT NULL REFERENCES checkpoints(message) ON DELETE CASCADE,
    path TEXT NOT NULL,
    original TEXT,
    result TEXT,
    executable INTEGER NOT NULL,
    restored INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(message,path)
);
