use crate::{
    agent::Provider,
    folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::{Connection, TransactionBehavior, params};
use serde::{Deserialize, Serialize};

// Old clients omit the field. A present but unreadable binding must never mean "default".
pub fn binding<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> std::result::Result<Option<String>, D::Error> {
    String::deserialize(d).map(Some)
}

pub fn upgrade(db: &Connection) -> Result<()> {
    db.execute_batch(include_str!("profiles.sql"))?;
    for table in [
        "chats",
        "agent_replies",
        "followups",
        "schedules",
        "agent_usage",
        "reconnect",
    ] {
        if db.table_exists(None, table)?
            && !db
                .prepare(&format!("SELECT * FROM {table}"))?
                .column_names()
                .any(|s| s == "profile")
        {
            db.execute_batch(&format!("ALTER TABLE {table} ADD COLUMN profile TEXT"))?;
            if matches!(table, "followups" | "agent_usage" | "schedules") {
                let key = if table == "schedules" {
                    "json_quote(p.provider)"
                } else {
                    "p.provider"
                };
                db.execute_batch(&format!("UPDATE {table} SET profile=(SELECT id FROM profiles p WHERE p.id=p.provider AND {key}={table}.provider)"))?;
            }
        }
    }
    Ok(())
}

#[derive(Deserialize, Serialize)]
pub struct Profile {
    #[serde(skip_deserializing)]
    pub fallbacks: std::collections::BTreeMap<i64, String>,
    #[serde(skip_deserializing)]
    pub issue: Option<&'static str>,
    #[serde(skip_deserializing)]
    quota: String,
    executable: Option<String>,
    pub id: String,
    pub provider: Provider,
    name: String,
    enabled: bool,
    all: bool,
    projects: Vec<i64>,
    pub version: i64,
    #[serde(default)]
    pub config: i64,
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Request {
    List,
    Fallback {
        project: i64,
        source: String,
        target: Option<String>,
    },
    Save {
        profile: Profile,
    },
    Remove {
        id: String,
        version: i64,
    },
}

pub fn list(db: &Connection) -> Result<Vec<Profile>> {
    let mut stmt = db.prepare(
        "SELECT id,provider,name,enabled,all_projects,version,config,executable,
 (SELECT json_group_array(project) FROM profile_projects WHERE profile=p.id)
 FROM profiles p WHERE removed=0 ORDER BY rowid",
    )?;
    let mut result = vec![];
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        let id: String = r.get(0)?;
        let projects = serde_json::from_str(&r.get::<_, String>(8)?).map_err(|_| Error::Storage)?;
        let executable: Option<String> = r.get(7)?;
        result.push(Profile {
            issue: None,
            fallbacks: Default::default(),
            quota: quota_key(&r.get::<_, String>(1)?, executable.as_deref()),
            id,
            provider: serde_json::from_value(r.get::<_, String>(1)?.into())
                .map_err(|_| Error::Storage)?,
            name: r.get(2)?,
            enabled: r.get(3)?,
            all: r.get(4)?,
            version: r.get(5)?,
            config: r.get(6)?,
            executable,
            projects,
        });
    }
    let mut query = db.prepare("SELECT project,source,target FROM profile_fallbacks")?;
    let mut prefs = query.query([])?;
    while let Some(row) = prefs.next()? {
        let source: String = row.get(1)?;
        if let Some(p) = result.iter_mut().find(|p| p.binding() == source) {
            p.fallbacks.insert(row.get(0)?, row.get(2)?);
        }
    }
    Ok(result)
}
impl Profile {
    pub fn binding(&self) -> String {
        if self.config == 1 {
            self.id.clone()
        } else {
            format!("{}@{}", self.id, self.config)
        }
    }
    fn eligible(&self, project: i64) -> bool {
        self.enabled && (self.all || self.projects.contains(&project)) && self.issue.is_none()
    }
}

#[derive(Serialize, Deserialize, PartialEq, Debug)]
pub struct Alternative {
    pub profile: String,
    pub provider: Provider,
    pub model: Option<String>,
    pub remaining: Option<f64>,
    pub same: bool,
    pub preferred: bool,
    pub source_blocked: bool,
    pub verified: bool,
    pub required: bool,
    pub version: i64,
}

pub fn rank(
    db: &Connection,
    project: i64,
    source: &str,
    model: Option<&str>,
    child: bool,
    catalogs: &std::collections::HashMap<(i64, String), crate::transport::Models>,
) -> Result<Vec<Alternative>> {
    let mut profiles = list(db)?;
    scan(&mut profiles);
    let current = profiles
        .iter()
        .find(|p| p.binding() == source && p.eligible(project))
        .ok_or(Error::ProfileUnavailable)?;
    let limits = crate::usage::windows(db)?;
    let source_blocked = crate::usage::capacity(&limits, &current.quota, model).is_none();
    let mut choices = vec![];
    for p in &profiles {
        if !p.eligible(project)
            || p.quota == current.quota
            || (child && !matches!(p.provider, Provider::Codex | Provider::Claude))
        {
            continue;
        }
        let profile = p.binding();
        let same = p.provider == current.provider;
        let catalog = catalogs.get(&(project, profile.clone()));
        let requested = model.filter(|_| same);
        let target = match catalog {
            Some(c) => requested
                .filter(|id| c.choices.iter().any(|m| m.id == *id))
                .or(c.current.as_deref()),
            None => requested,
        };
        let Some(remaining) = crate::usage::capacity(&limits, &p.quota, target) else {
            continue;
        };
        let required = catalog.is_some_and(|c| target.is_none() && !c.choices.is_empty());
        choices.push((
            &p.quota,
            Alternative {
                profile,
                provider: p.provider,
                model: target.map(str::to_owned),
                remaining,
                same,
                preferred: current.fallbacks.get(&project) == Some(&p.binding()),
                source_blocked,
                verified: catalog.is_some(),
                required,
                version: p.version,
            },
        ));
    }
    choices.sort_by(|(_, a), (_, b)| {
        (b.same, b.remaining.is_some(), b.preferred)
            .cmp(&(a.same, a.remaining.is_some(), a.preferred))
            .then_with(|| {
                b.remaining
                    .unwrap_or_default()
                    .total_cmp(&a.remaining.unwrap_or_default())
            })
    });
    let mut seen = std::collections::HashSet::new();
    Ok(choices
        .into_iter()
        .filter_map(|(key, a)| seen.insert(key).then_some(a))
        .collect())
}

pub fn quota_key(provider: &str, path: Option<&str>) -> String {
    use sha2::{Digest, Sha256};
    match path {
        None => provider.into(),
        Some(path) => {
            let digest = Sha256::digest(path.as_bytes());
            let mut key = String::from(provider);
            key.push(':');
            for byte in digest {
                use std::fmt::Write;
                write!(&mut key, "{byte:02x}").unwrap();
            }
            key
        }
    }
}
pub fn path(db: &Connection, key: &str) -> Result<Option<String>> {
    Ok(db.query_row("SELECT executable FROM profiles WHERE (CASE WHEN config=1 THEN id ELSE id||'@'||config END)=?",[key],|r|r.get(0))?)
}
pub fn check(db: &Connection, project: i64, provider: Provider, key: &str) -> Result<()> {
    if !db.query_row(
        "SELECT EXISTS(SELECT 1 FROM eligible_profiles WHERE provider=? AND binding=? AND project=?)",
        params![provider.name(), key, project],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(Error::ProfileUnavailable);
    }
    Ok(())
}
pub fn scan(profiles: &mut [Profile]) {
    for p in profiles {
        let path = p.executable.as_deref();
        p.issue = match p.provider {
            Provider::Acp => crate::acp::command(path),
            Provider::Copilot => crate::acp::copilot(path, crate::activity::Access::Read),
            Provider::Antigravity => crate::acp::antigravity(path),
            Provider::Codex => crate::codex::command(path),
            Provider::Claude => crate::claude::command(path),
        }
        .err();
    }
}

fn change(db: &Connection, request: Request) -> Result<()> {
    let id = match request {
        Request::List => return Ok(()),
        Request::Fallback {
            project,
            source,
            target,
        } => {
            db.execute(
                "DELETE FROM profile_fallbacks WHERE project=? AND source=?",
                params![project, source],
            )?;
            if let Some(target) = target {
                let mut rows = list(db)?;
                scan(&mut rows);
                let get = |key: &str| {
                    rows.iter()
                        .find(|p| p.binding() == key && p.eligible(project))
                        .ok_or(Error::ProfileUnavailable)
                };
                let (a, b) = (get(&source)?, get(&target)?);
                if a.provider != b.provider || a.quota == b.quota {
                    return Err(Error::Invalid);
                }
                db.execute(
                    "INSERT INTO profile_fallbacks VALUES(?,?,?)",
                    params![project, source, target],
                )?;
            }
            return Ok(());
        }
        Request::Remove { id, version } => {
            let changed = db.execute(
                "UPDATE profiles SET removed=1,enabled=0,version=version+1
 WHERE id=? AND version=? AND id<>provider AND removed=0",
                params![id, version],
            )?;
            if changed != 1 {
                return Err(Error::Stale);
            }
            id
        }
        Request::Save { profile: p } => {
            let name = workspace::title(&p.name)?;
            if p.all && !p.projects.is_empty() || p.id.is_empty() && !p.all && p.projects.is_empty()
            {
                return Err(Error::Invalid);
            }
            if let Some(path) = &p.executable
                && !db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM profiles WHERE id=? AND executable=?)",
                    params![p.id, path],
                    |r| r.get::<_, bool>(0),
                )?
                && (path.len() > 4096
                    || path.chars().any(char::is_control)
                    || crate::transport::validate(path).is_err())
            {
                return Err(Error::Invalid);
            }
            let provider = p.provider.name();
            let duplicate = db.query_row(
                "SELECT EXISTS(SELECT 1 FROM profiles
 WHERE provider=? AND name=? AND id<>? AND removed=0)",
                params![provider, name, p.id],
                |r| r.get::<_, bool>(0),
            )?;
            if duplicate {
                return Err(Error::Duplicate);
            }
            let id = if p.id.is_empty() {
                db.query_row(
                    "INSERT INTO profiles(id,provider,name,enabled,all_projects,executable)
 VALUES(lower(hex(randomblob(16))),?,?,?,?,?) RETURNING id",
                    params![provider, name, p.enabled, p.all, p.executable],
                    |r| r.get::<_, String>(0),
                )?
            } else {
                let changed = db.execute(
                    "UPDATE profiles SET name=?,enabled=?,all_projects=?,
 config=config+(executable IS NOT ?),executable=?,version=version+1
 WHERE id=? AND provider=? AND version=? AND removed=0",
                    params![
                        name,
                        p.enabled,
                        p.all,
                        p.executable,
                        p.executable,
                        p.id,
                        provider,
                        p.version
                    ],
                )?;
                if changed != 1 {
                    return Err(Error::Stale);
                }
                p.id
            };
            db.execute("DELETE FROM profile_projects WHERE profile=?", [&id])?;
            for project in p.projects {
                db.execute(
                    "INSERT INTO profile_projects VALUES(?,?)",
                    params![id, project],
                )?;
            }
            id
        }
    };
    db.execute("DELETE FROM profile_fallbacks WHERE NOT EXISTS(SELECT 1 FROM eligible_profiles e WHERE e.project=profile_fallbacks.project AND e.binding=source) OR NOT EXISTS(SELECT 1 FROM eligible_profiles e WHERE e.project=profile_fallbacks.project AND e.binding=target)",[])?;
    db.execute(
        "UPDATE schedule_runs SET status='profileUnavailable'
 WHERE status='starting' AND schedule IN (
 SELECT id FROM schedules s WHERE (profile=?1 OR profile GLOB ?1||'@*') AND NOT EXISTS(
 SELECT 1 FROM eligible_profiles WHERE binding=s.profile AND project=s.project))",
        [&id],
    )?;
    // A revoked batch cannot match the active turn again, even after re-enabling.
    db.execute(
        "UPDATE schedules SET enabled=0,next=NULL,version=version+1
 WHERE (profile=?1 OR profile GLOB ?1||'@*') AND enabled AND NOT EXISTS(
 SELECT 1 FROM eligible_profiles WHERE binding=schedules.profile AND project=schedules.project)",
        [&id],
    )?;
    db.execute(
        "UPDATE followups SET batch=-abs(batch)
 WHERE (profile=?1 OR profile GLOB ?1||'@*') AND NOT EXISTS(
 SELECT 1 FROM eligible_profiles e JOIN chats c ON c.project=e.project
 WHERE c.id=followups.chat AND e.binding=followups.profile)",
        [id],
    )?;
    Ok(())
}
pub async fn handle(Json(request): Json<Request>) -> Result<Json<Vec<Profile>>> {
    tokio::task::spawn_blocking(move || {
        let mut db = workspace::connection(&folders::data_dir()?)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        change(&tx, request)?;
        let mut profiles = list(&tx)?;
        tx.commit()?;
        scan(&mut profiles);
        Ok(Json(profiles))
    })
    .await
    .map_err(|_| Error::Storage)?
}
