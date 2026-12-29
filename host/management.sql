CREATE TABLE IF NOT EXISTS device_sends (
    device TEXT NOT NULL REFERENCES device_grants(id) ON DELETE CASCADE,
    nonce TEXT NOT NULL,
    chat INTEGER NOT NULL,
    digest BLOB NOT NULL,
    queued INTEGER NOT NULL,
    expires INTEGER NOT NULL,
    PRIMARY KEY(device, nonce)
);
CREATE INDEX IF NOT EXISTS send_expiry ON device_sends(expires);
CREATE TABLE IF NOT EXISTS last_agent (
    chat INTEGER PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
    project INTEGER NOT NULL,
    folder TEXT NOT NULL,
    profile TEXT NOT NULL,
    provider TEXT NOT NULL,
    access TEXT NOT NULL
);
