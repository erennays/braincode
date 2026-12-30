use crate::{
    activity::{Access, MAX_DETAIL},
    attachments::{self, Attachment},
    folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Deserialize)]
pub struct Draft {
    project: i64,
    chat: i64,
    folder: String,
    version: Option<i64>,
    body: Option<String>,
    files: Option<Vec<Attachment>>,
}

pub async fn draft(Json(input): Json<Draft>) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || access_draft(input).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}

fn access_draft(input: Draft) -> Result<Value> {
    let mut db = workspace::connection(&folders::data_dir()?)?;
    let behavior = if input.body.is_some() {
        TransactionBehavior::Immediate
    } else {
        TransactionBehavior::Deferred
    };
    let tx = db.transaction_with_behavior(behavior)?;
    let chat = input.chat;
    let folder = workspace::effective_folder(&tx, input.project, Some(chat))?;
    if folder != input.folder {
        return Err(Error::Stale);
    }
    let result = if let Some(body) = input.body {
        if body.chars().count() > 120_000 {
            return Err(Error::Invalid);
        }
        let version = input.version.ok_or(Error::Invalid)?;
        let files = input.files.as_deref().map(encode).transpose()?;
        if version == 0 {
            tx.execute(
                "INSERT OR IGNORE INTO drafts(chat,folder,version,body,files) VALUES(?,?,0,'','[]')",
                params![chat, folder],
            )?;
        }
        let changed = tx.execute(
            "UPDATE drafts SET version=version+1,body=?,files=COALESCE(?,files)
             WHERE chat=? AND folder=? AND version=?",
            params![body, files, chat, folder, version],
        )?;
        if changed != 1 {
            return Err(Error::Stale);
        }
        json!({"version":version+1})
    } else {
        let row = tx
            .query_row(
                "SELECT version,body,files,folder FROM drafts WHERE chat=?",
                [chat],
                |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                    ))
                },
            )
            .optional()?;
        if let Some((version, body, files, original)) = row {
            if original != folder {
                return Err(Error::Stale);
            }
            json!({"version":version,"body":body,"files":decode(&files)?})
        } else {
            json!({"version":0,"body":"","files":[]})
        }
    };
    tx.commit()?;
    Ok(result)
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Shelf {
    List,
    Save {
        project: i64,
        chat: i64,
        folder: String,
        version: i64,
    },
    Restore {
        project: i64,
        chat: i64,
        folder: String,
        version: i64,
        id: String,
        expired: bool,
    },
}

pub async fn shelf(Json(input): Json<Shelf>) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || {
        let mut db = workspace::connection(&folders::data_dir()?)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute("UPDATE saved_prompts SET files='[]' WHERE created<=unixepoch()-86400 AND files!='[]'", [])?;
        match input {
            Shelf::List => {
                let mut stmt = tx.prepare("SELECT id,substr(body,1,100),names,files='[]' AND names!='[]' FROM saved_prompts ORDER BY rowid DESC")?;
                let rows = stmt.query_map([], |r| Ok(json!({
                    "id":r.get::<_,String>(0)?, "preview":r.get::<_,String>(1)?,
                    "names":serde_json::from_str::<Vec<String>>(&r.get::<_,String>(2)?).unwrap_or_default(), "expired":r.get::<_,bool>(3)?
                })))?.collect::<rusqlite::Result<Vec<_>>>()?;
                drop(stmt);
                tx.commit()?;
                return Ok(Json(json!(rows)));
            }
            Shelf::Save {project,chat,folder,version} => {
                if workspace::effective_folder(&tx, project, Some(chat))? != folder {
                    return Err(Error::Stale);
                }
                if tx.execute("INSERT INTO saved_prompts(id,body,files,names)
                    SELECT lower(hex(randomblob(16))),body,files,
                    (SELECT json_group_array(json_extract(value,'$.name')) FROM json_each(d.files))
                    FROM drafts d WHERE chat=? AND folder=? AND version=? AND (body!='' OR files!='[]')
                    AND (SELECT count(*) FROM saved_prompts)<100",params![chat,folder,version])? != 1 {
                    return Err(Error::Stale);
                }
                tx.execute("UPDATE drafts SET version=version+1,body='',files='[]' WHERE chat=?",[chat])?;
            }
            Shelf::Restore {project,chat,folder,version,id,expired} => {
                if workspace::effective_folder(&tx, project, Some(chat))? != folder {
                    return Err(Error::Stale);
                }
                if version == 0 {
                    tx.execute("INSERT OR IGNORE INTO drafts(chat,folder,version,body,files) VALUES(?,?,0,'','[]')",params![chat,folder])?;
                }
                if tx.execute("UPDATE drafts SET version=version+1,(body,files)=(SELECT body,files FROM saved_prompts WHERE id=?1)
                    WHERE chat=?2 AND folder=?3 AND version=?4 AND body='' AND files='[]'
                    AND EXISTS(SELECT 1 FROM saved_prompts WHERE id=?1 AND (files='[]' AND names!='[]')=?5)",
                    params![id,chat,folder,version,expired])? != 1 {
                    return Err(Error::Stale);
                }
                tx.execute("DELETE FROM saved_prompts WHERE id=?", [id])?;
            }
        }
        tx.commit()?;
        Ok(Json(json!(true)))
    }).await.map_err(|_| Error::Storage)?
}

pub(crate) fn encode(files: &[Attachment]) -> Result<String> {
    attachments::check(files)?;
    serde_json::to_string(files).map_err(|_| Error::Invalid)
}
fn decode(files: &str) -> Result<Vec<Attachment>> {
    serde_json::from_str(files).map_err(|_| Error::Storage)
}

#[derive(Serialize)]
pub struct Preview {
    #[serde(skip_serializing_if = "Option::is_none")]
    objective: Option<String>,
    pub profile: Option<String>,
    pub id: i64,
    pub body: String,
    files: i64,
    provider: String,
    model: Option<String>,
    pub access: Access,
    pub plan: bool,
}

pub fn list(db: &Connection, chat: i64) -> Result<Vec<Preview>> {
    let mut query = db.prepare(
        "SELECT id,body,file_count,provider,model,access,profile,plan,objective FROM followups
         WHERE chat=? ORDER BY position,id",
    )?;
    let rows = query.query_map([chat], |r| {
        Ok(Preview {
            objective: r.get(8)?,
            profile: r.get(6)?,
            id: r.get(0)?,
            body: r.get(1)?,
            files: r.get(2)?,
            provider: r.get(3)?,
            model: r.get(4)?,
            access: serde_json::from_str(&r.get::<_, String>(5)?).unwrap_or_default(),
            plan: r.get(7)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

pub struct Pending {
    pub objective: Option<String>,
    pub profile: String,
    pub batch: i64,
    pub provider: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub access: Access,
    pub plan: bool,
    pub body: String,
    pub files: Vec<Attachment>,
}

pub fn enqueue(db: &Connection, chat: i64, folder: &str, entry: Pending) -> Result<()> {
    insert(db, chat, folder, entry, false)
}

pub fn restore(db: &Connection, chat: i64, folder: &str, entry: Pending) -> Result<()> {
    insert(db, chat, folder, entry, true)
}

fn insert(db: &Connection, chat: i64, folder: &str, entry: Pending, restore: bool) -> Result<()> {
    if entry.body.chars().count() > 120_000
        || entry.body.trim().is_empty() && entry.files.is_empty()
    {
        return Err(Error::Invalid);
    }
    let files = encode(&entry.files)?;
    let access = serde_json::to_string(&entry.access).map_err(|_| Error::Invalid)?;
    let inserted = db.execute(
        "INSERT INTO followups(chat,folder,batch,provider,model,effort,access,plan,body,files,file_count,profile,objective,position)
         SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,CASE WHEN ? THEN COALESCE(MIN(position),0)-1 ELSE COALESCE(MAX(position),0)+1 END FROM followups
         WHERE chat=? HAVING COUNT(*)<100 OR ?",
        params![chat, folder, entry.batch, entry.provider, entry.model, entry.effort, access,
            entry.plan, entry.body, files, entry.files.len() as i64, entry.profile, entry.objective, restore, chat, restore],
    )?;
    if inserted != 1 {
        return Err(Error::Invalid);
    }
    Ok(())
}

pub fn next(db: &Connection, chat: i64, folder: &str) -> Result<(i64, Pending)> {
    let mut query = db.prepare(
        "SELECT id,batch,provider,model,effort,access,plan,body,files,folder,profile,objective
         FROM followups WHERE chat=? ORDER BY position,id LIMIT 1",
    )?;
    let mut rows = query.query([chat])?;
    let row = rows.next()?.ok_or(Error::Stale)?;
    let original: String = row.get(9)?;
    if original != folder {
        return Err(Error::Stale);
    }
    Ok((
        row.get(0)?,
        Pending {
            objective: row.get(11)?,
            profile: row.get::<_, Option<String>>(10)?.ok_or(Error::Forbidden)?,
            batch: row.get(1)?,
            provider: row.get(2)?,
            model: row.get(3)?,
            effort: row.get(4)?,
            access: serde_json::from_str(&row.get::<_, String>(5)?).map_err(|_| Error::Storage)?,
            plan: row.get(6)?,
            body: row.get(7)?,
            files: decode(&row.get::<_, String>(8)?)?,
        },
    ))
}

/// The text of a queued message that can still join the running turn.
pub fn steerable(db: &Connection, chat: i64, id: i64, batch: i64, profile: &str) -> Result<String> {
    db.query_row(
        "SELECT body FROM followups WHERE chat=? AND id=? AND batch=? AND profile=? AND plan=0 AND file_count=0",
        params![chat, id, batch, profile],
        |r| r.get(0),
    )
    .optional()?
    .filter(|body: &String| {
        !body.trim().is_empty() && !body.starts_with('/') && body.len() <= MAX_DETAIL
    })
    .ok_or(Error::Invalid)
}

pub fn change(
    db: &Connection,
    chat: i64,
    id: i64,
    operation: &str,
    body: Option<&str>,
) -> Result<()> {
    let n = match operation {
        "remove" => db.execute(
            "DELETE FROM followups WHERE chat=? AND id=?",
            params![chat, id],
        )?,
        "first" => db.execute(
            "UPDATE followups SET position=(SELECT MIN(position)-1 FROM followups WHERE chat=?1)
             WHERE chat=?1 AND id=?2",
            params![chat, id],
        )?,
        "edit" => {
            let body = body
                .filter(|s| s.chars().count() <= 120_000)
                .ok_or(Error::Invalid)?;
            db.execute(
                "UPDATE followups SET body=? WHERE chat=? AND id=? AND (? OR file_count>0)",
                params![body, chat, id, !body.trim().is_empty()],
            )?
        }
        _ => return Err(Error::Invalid),
    };
    if n != 1 {
        return Err(Error::Stale);
    }
    Ok(())
}
