CREATE TABLE IF NOT EXISTS idle_policy(
    id INTEGER PRIMARY KEY CHECK(id=1),
    days INTEGER NOT NULL CHECK(days BETWEEN 0 AND 90)
);
INSERT OR IGNORE INTO idle_policy VALUES(1,0);

-- Older empty chats have no creation timestamp. Give them a full interval after migration.
CREATE TABLE IF NOT EXISTS idle_since(
    chat INTEGER PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
    since INTEGER NOT NULL DEFAULT (unixepoch())
);
INSERT OR IGNORE INTO idle_since(chat)
SELECT id FROM chats WHERE NOT EXISTS(SELECT 1 FROM messages WHERE chat=chats.id);
CREATE TRIGGER IF NOT EXISTS idle_new AFTER INSERT ON chats
BEGIN
    INSERT INTO idle_since(chat) VALUES(new.id);
END;
