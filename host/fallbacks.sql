CREATE TABLE IF NOT EXISTS profile_fallbacks(
 project INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 source TEXT NOT NULL,
 target TEXT NOT NULL CHECK(source<>target),
 PRIMARY KEY(project,source)
);
CREATE TABLE IF NOT EXISTS selection_versions(
 chat INTEGER PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
 version INTEGER NOT NULL
);
CREATE TRIGGER IF NOT EXISTS profile_selection_changed AFTER UPDATE OF profile ON chats
WHEN OLD.profile IS NOT NEW.profile BEGIN
 INSERT INTO selection_versions VALUES(NEW.id,1)
 ON CONFLICT(chat) DO UPDATE SET version=version+1;
END;
