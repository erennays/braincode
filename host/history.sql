CREATE TABLE IF NOT EXISTS history_permission(
    id INTEGER PRIMARY KEY CHECK(id=1), codex INTEGER NOT NULL, claude INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS native_session(session TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS history_cursor(
    file TEXT PRIMARY KEY, size INTEGER NOT NULL, modified TEXT NOT NULL, offset INTEGER NOT NULL,
    state TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS history_usage(
    event TEXT PRIMARY KEY, session TEXT NOT NULL, provider TEXT NOT NULL, model TEXT,
    created INTEGER NOT NULL, input INTEGER NOT NULL, cached INTEGER NOT NULL,
    writes INTEGER, hour INTEGER, output INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS history_date ON history_usage(created);
CREATE VIEW IF NOT EXISTS outside_usage AS
    SELECT provider,model,created,input,cached,writes,hour,output,session AS conversation,
           input+output AS processed,0 AS partial,NULL AS cost_usd
    FROM history_usage h WHERE NOT EXISTS(SELECT 1 FROM native_session n WHERE n.session=h.session);
