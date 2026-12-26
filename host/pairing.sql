CREATE TABLE IF NOT EXISTS device_grants (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    verifier BLOB UNIQUE,
    pending INTEGER NOT NULL CHECK (pending IN (0, 1)),
    readable INTEGER NOT NULL DEFAULT 0 CHECK (readable IN (0,1)),
    updated INTEGER NOT NULL,
    expires INTEGER NOT NULL,
    revoked INTEGER,
    CHECK ((revoked IS NULL) = (verifier IS NOT NULL))
);
