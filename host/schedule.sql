CREATE TABLE schedules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  chat INTEGER REFERENCES chats(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  body TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT,
  access TEXT NOT NULL,
  days INTEGER NOT NULL,
  time TEXT NOT NULL,
  enabled INTEGER NOT NULL,
  next INTEGER
);
CREATE INDEX schedule_due ON schedules(next);
CREATE INDEX schedule_chat ON schedules(chat);
CREATE TABLE schedule_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  schedule INTEGER NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  created INTEGER NOT NULL DEFAULT (unixepoch()),
  chat INTEGER REFERENCES chats(id) ON DELETE SET NULL,
  message INTEGER REFERENCES agent_replies(message) ON DELETE SET NULL,
  status TEXT NOT NULL
);
CREATE INDEX runs_by_schedule ON schedule_runs(schedule,id);
CREATE INDEX runs_by_message ON schedule_runs(message);
CREATE INDEX runs_by_chat ON schedule_runs(chat);
