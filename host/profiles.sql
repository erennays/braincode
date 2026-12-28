CREATE TABLE IF NOT EXISTS profiles(
 id TEXT PRIMARY KEY, provider TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE,
 enabled INTEGER NOT NULL DEFAULT 1, removed INTEGER NOT NULL DEFAULT 0,
 version INTEGER NOT NULL DEFAULT 1, config INTEGER NOT NULL DEFAULT 1,
 all_projects INTEGER NOT NULL, executable TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS profile_names ON profiles(provider,name) WHERE removed=0;
CREATE TABLE IF NOT EXISTS profile_projects(
 profile TEXT NOT NULL REFERENCES profiles(id),
 project INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
 PRIMARY KEY(profile,project)
);
INSERT OR IGNORE INTO profiles(id,provider,name,all_projects) VALUES
 ('codex','codex','Codex',1),('claude','claude','Claude',1),
 ('antigravity','antigravity','Antigravity',1),('copilot','copilot','Copilot',1),('acp','acp','ACP',1);

CREATE VIEW IF NOT EXISTS eligible_profiles AS
SELECT p.provider, CASE WHEN p.config=1 THEN p.id ELSE p.id||'@'||p.config END AS binding, j.id AS project
FROM profiles p JOIN projects j ON p.all_projects OR EXISTS (
  SELECT 1 FROM profile_projects x WHERE x.profile=p.id AND x.project=j.id
)
WHERE p.enabled AND NOT p.removed;
