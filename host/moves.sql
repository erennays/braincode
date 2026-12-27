CREATE TABLE IF NOT EXISTS move_info (
    entry INTEGER PRIMARY KEY REFERENCES moves(id) ON DELETE CASCADE,
    project INTEGER NOT NULL,
    chat INTEGER NOT NULL,
    reply INTEGER NOT NULL,
    identity TEXT NOT NULL,
    destination TEXT,
    forwarded TEXT,
    restored INTEGER
);
CREATE INDEX IF NOT EXISTS moves_by_project ON move_info(project, restored);
CREATE TABLE IF NOT EXISTS code_folders (
    project INTEGER PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
    vault TEXT NOT NULL,
    folder TEXT NOT NULL
);
