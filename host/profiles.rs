use crate::{
    agent::Provider,
    folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::{Connection, TransactionBehavior, params};
use serde::{Deserialize, Serialize};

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
    pub id: String,
    pub provider: Provider,
    name: String,
    enabled: bool,
    all: bool,
    projects: Vec<i64>,
    version: i64,
    #[serde(default)]
    pub config: i64,
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Request {
    List,
    Save { profile: Profile },
    Remove { id: String, version: i64 },
}

pub fn list(db: &Connection) -> Result<Vec<Profile>> {
    let mut stmt=db.prepare("SELECT id,provider,name,enabled,all_projects,version,config FROM profiles WHERE removed=0 ORDER BY rowid")?;
    let mut result = vec![];
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        let id: String = r.get(0)?;
        let projects = db
            .prepare("SELECT project FROM profile_projects WHERE profile=? ORDER BY project")?
            .query_map([&id], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        result.push(Profile {
            id,
            provider: serde_json::from_value(r.get::<_, String>(1)?.into())
                .map_err(|_| Error::Storage)?,
            name: r.get(2)?,
            enabled: r.get(3)?,
            all: r.get(4)?,
            version: r.get(5)?,
            config: r.get(6)?,
            projects,
        });
    }
    Ok(result)
}
pub fn check(db: &Connection, project: i64, provider: Provider, key: &str) -> Result<()> {
    if !db.query_row(
        "SELECT EXISTS(SELECT 1 FROM profiles p WHERE provider=? AND enabled AND NOT removed
 AND (CASE WHEN config=1 THEN id ELSE id||'@'||config END)=?
 AND (all_projects OR EXISTS(SELECT 1 FROM profile_projects WHERE profile=p.id AND project=?)))",
        params![provider.name(), key, project],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(Error::Forbidden);
    }
    Ok(())
}
fn change(db: &Connection, request: Request) -> Result<()> {
    let id = match request {
        Request::List => return Ok(()),
        Request::Remove { id, version } => {
            if db.execute("UPDATE profiles SET removed=1,enabled=0,version=version+1 WHERE id=? AND version=? AND id<>provider AND removed=0",params![id,version])?!=1{return Err(Error::Stale)}
            id
        }
        Request::Save { profile: p } => {
            let name = workspace::title(&p.name)?;
            if p.all && !p.projects.is_empty() || p.id.is_empty() && !p.all && p.projects.is_empty()
            {
                return Err(Error::Invalid);
            }
            let provider = p.provider.name();
            if db.query_row("SELECT EXISTS(SELECT 1 FROM profiles WHERE provider=? AND name=? AND id<>? AND removed=0)",params![provider,name,p.id],|r|r.get::<_,bool>(0))?{return Err(Error::Duplicate)}
            let id = if p.id.is_empty() {
                db.query_row("INSERT INTO profiles(id,provider,name,enabled,all_projects) VALUES(lower(hex(randomblob(16))),?,?,?,?) RETURNING id",params![provider,name,p.enabled,p.all],|r|r.get::<_,String>(0))?
            } else {
                if db.execute("UPDATE profiles SET name=?,enabled=?,all_projects=?,version=version+1 WHERE id=? AND provider=? AND version=? AND removed=0",params![name,p.enabled,p.all,p.id,provider,p.version])?!=1{return Err(Error::Stale)}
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
    db.execute("UPDATE schedules SET enabled=0,next=NULL,version=version+1 WHERE profile=?1 AND NOT EXISTS(SELECT 1 FROM profiles p WHERE id=?1 AND enabled AND (all_projects OR EXISTS(SELECT 1 FROM profile_projects x WHERE x.profile=p.id AND x.project=schedules.project)))",[&id])?;
    db.execute("UPDATE followups SET batch=-abs(batch) WHERE profile=?1 AND NOT EXISTS(SELECT 1 FROM profiles p JOIN chats c ON c.id=followups.chat WHERE p.id=?1 AND enabled AND (all_projects OR EXISTS(SELECT 1 FROM profile_projects x WHERE x.profile=p.id AND x.project=c.project)))",[id])?;
    Ok(())
}
pub async fn handle(Json(request): Json<Request>) -> Result<Json<Vec<Profile>>> {
    tokio::task::spawn_blocking(move || {
        let mut db = workspace::connection(&folders::data_dir()?)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        change(&tx, request)?;
        let profiles = list(&tx)?;
        tx.commit()?;
        Ok(Json(profiles))
    })
    .await
    .map_err(|_| Error::Storage)?
}
