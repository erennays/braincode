-- A place next to the active list. It ends by itself when a newer message arrives.
CREATE TABLE IF NOT EXISTS shelf(
    chat INTEGER PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('settled','snoozed','unread')),
    latest INTEGER NOT NULL,
    until INTEGER CHECK((until IS NULL)=(kind!='snoozed'))
);
CREATE TABLE IF NOT EXISTS actions(
    id INTEGER PRIMARY KEY,
    project INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    icon TEXT NOT NULL,
    command TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS preferences(
    id INTEGER PRIMARY KEY CHECK(id=1),
    awake INTEGER NOT NULL CHECK(awake IN (0,1)),
    renew INTEGER NOT NULL CHECK(renew IN (0,1))
);
INSERT OR IGNORE INTO preferences VALUES(1,1,0);
