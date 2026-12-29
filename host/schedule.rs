//! Prompts sent once or on chosen weekdays, in this computer's local time.
use crate::{
    activity::Access,
    agent::{Pool, Provider, Task},
    folders, guard,
    workspace::{self, Error, Result},
};
use axum::{Json, extract::State};
use rusqlite::{Connection, OptionalExtension, Row, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use std::{thread, time::Duration};

/// A prompt later than this was missed, because BrainCode was closed or the computer was asleep.
pub(crate) const GRACE: i64 = 60;
const HISTORY: i64 = 20;

/// Bit 0 of `days` is Sunday. Zero means once, with a date in `time`.
#[derive(Serialize, Deserialize)]
pub struct Plan {
    name: String,
    project: i64,
    /// None opens a new conversation for every run.
    chat: Option<i64>,
    body: String,
    provider: Option<Provider>,
    #[serde(default, deserialize_with = "crate::profiles::binding")]
    profile: Option<String>,
    model: Option<String>,
    access: Access,
    days: u8,
    time: String,
    enabled: bool,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Request {
    List,
    Save {
        /// The entry and the version it was opened at. None adds an entry.
        entry: Option<(i64, i64)>,
        plan: Plan,
    },
    Enable {
        entry: (i64, i64),
        value: bool,
    },
    Remove {
        entry: (i64, i64),
    },
    Run {
        entry: (i64, i64),
    },
}

#[derive(Serialize)]
struct Run {
    id: i64,
    created: i64,
    chat: Option<i64>,
    status: String,
}

#[derive(Serialize)]
pub struct Entry {
    id: i64,
    version: i64,
    #[serde(flatten)]
    plan: Plan,
    next: Option<i64>,
    runs: Vec<Run>,
}

fn next(db: &Connection, days: u8, time: &str, after: i64) -> Result<Option<i64>> {
    // SQLite applies the system time zone, including daylight saving changes.
    let format = if days == 0 { "%Y-%m-%dT%H:%M" } else { "%H:%M" };
    let valid: bool = db.query_row(
        "SELECT COALESCE(strftime(?1,?2,'+0 days')=?2,0)",
        params![format, time],
        |r| r.get(0),
    )?;
    if !valid || days > 127 {
        return Err(Error::Invalid);
    }
    Ok(db.query_row(
        "WITH RECURSIVE day(n) AS (SELECT 0 UNION ALL SELECT n+1 FROM day WHERE n<7),
         local(d) AS (SELECT date(?1,'unixepoch','localtime','+'||n||' days') FROM day),
         slot(at) AS (
             SELECT strftime('%s',?2,'utc') WHERE ?3=0
             UNION ALL SELECT strftime('%s',d||' '||?2,'utc') FROM local
             WHERE (?3 >> strftime('%w',d)) & 1)
         SELECT MIN(CAST(at AS INTEGER)) FROM slot WHERE CAST(at AS INTEGER)>?1",
        params![after, time, days],
        |r| r.get(0),
    )?)
}

fn now(db: &Connection) -> Result<i64> {
    Ok(db.query_row("SELECT unixepoch()", [], |r| r.get(0))?)
}

fn encode<T: Serialize>(value: T) -> Result<String> {
    serde_json::to_string(&value).map_err(|_| Error::Invalid)
}

fn plan(r: &Row) -> rusqlite::Result<Plan> {
    Ok(Plan {
        name: r.get("name")?,
        project: r.get("project")?,
        chat: r.get("chat")?,
        body: r.get("body")?,
        profile: Some(r.get::<_, Option<String>>("profile")?.unwrap_or_default()),
        provider: serde_json::from_str(&r.get::<_, String>("provider")?).ok(),
        model: r.get("model")?,
        access: serde_json::from_str(&r.get::<_, String>("access")?).unwrap_or_default(),
        days: r.get("days")?,
        time: r.get("time")?,
        enabled: r.get("enabled")?,
    })
}

fn save(db: &Connection, entry: Option<(i64, i64)>, plan: &Plan) -> Result<()> {
    let provider = plan.provider.ok_or(Error::Invalid)?;
    let profile = plan.profile.as_deref().unwrap_or(provider.name());

    let name = workspace::title(&plan.name)?;
    if plan.body.trim().is_empty()
        || plan.body.chars().count() > 120_000
        || plan.model.as_ref().is_some_and(|m| m.len() > 200)
    {
        return Err(Error::Invalid);
    }
    let folder = workspace::effective_folder(db, plan.project, plan.chat)?;
    crate::profiles::check(db, plan.project, provider, profile)?;
    guard::Guard::find(db, &folders::resolve(&folder)?)?;
    if let Some(chat) = plan.chat {
        // Subagents have their own restricted flow.
        let child: bool = db.query_row(
            "SELECT parent IS NOT NULL FROM chats WHERE id=?",
            [chat],
            |r| r.get(0),
        )?;
        if child {
            return Err(Error::Invalid);
        }
    }
    let next = next(db, plan.days, &plan.time, now(db)?)?;
    if plan.enabled && next.is_none() {
        return Err(Error::Invalid);
    }
    let next = next.filter(|_| plan.enabled);
    let (provider, access) = (encode(provider)?, encode(plan.access)?);
    let changed = if let Some((id, version)) = entry {
        db.execute(
            "UPDATE schedules SET version=version+1,project=?,chat=?,name=?,body=?,provider=?,model=?,
             access=?,days=?,time=?,enabled=?,next=?,profile=? WHERE id=? AND version=?",
            params![
                plan.project, plan.chat, name, plan.body, provider, plan.model, access, plan.days,
                plan.time, plan.enabled, next,profile, id, version
            ],
        )?
    } else {
        db.execute(
            "INSERT INTO schedules(project,chat,name,body,provider,model,access,days,time,enabled,next,profile)
             SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM schedules)<100",
            params![
                plan.project, plan.chat, name, plan.body, provider, plan.model, access, plan.days,
                plan.time, plan.enabled, next,profile
            ],
        )?
    };
    if changed != 1 {
        return Err(Error::Stale);
    }
    Ok(())
}

fn record(db: &Connection, schedule: i64, status: &str) -> Result<i64> {
    db.execute(
        "INSERT INTO schedule_runs(schedule,status) VALUES(?,?)",
        params![schedule, status],
    )?;
    let id = db.last_insert_rowid();
    db.execute(
        "DELETE FROM schedule_runs WHERE schedule=?1 AND id NOT IN
         (SELECT id FROM schedule_runs WHERE schedule=?1 ORDER BY id DESC LIMIT ?2)",
        params![schedule, HISTORY],
    )?;
    Ok(id)
}

/// Records a run unless the previous one is still active.
fn claim(db: &Connection, schedule: i64) -> Result<Option<i64>> {
    let active: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM schedule_runs r LEFT JOIN agent_replies a ON a.message=r.message
         WHERE r.schedule=? AND (r.status='starting' AND r.created>=unixepoch()-120
         OR a.status='running' AND a.updated>=unixepoch()-30))",
        [schedule],
        |r| r.get(0),
    )?;
    if active {
        return Ok(None);
    }
    record(db, schedule, "starting").map(Some)
}

/// Moves every due entry forward before anything is sent, so a crash or a second host cannot repeat a prompt.
fn due(db: &mut Connection, blocked: bool) -> Result<Vec<(i64, Plan)>> {
    let now = now(db)?;
    let waiting: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM schedules WHERE next<=?)",
        [now],
        |r| r.get(0),
    )?;
    if !waiting {
        return Ok(Vec::new());
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let runs = advance(&tx, now, blocked)?;
    tx.commit()?;
    Ok(runs)
}

pub(crate) fn skip_due(db: &Connection) -> Result<()> {
    advance(db, now(db)?, true).map(drop)
}

fn advance(tx: &Connection, now: i64, blocked: bool) -> Result<Vec<(i64, Plan)>> {
    let rows = tx
        .prepare("SELECT * FROM schedules WHERE next<=? ORDER BY next,id")?
        .query_map([now], |r| {
            Ok((r.get::<_, i64>("id")?, r.get::<_, i64>("next")?, plan(r)?))
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut runs = Vec::new();
    for (id, at, plan) in rows {
        // A one-time entry is spent even if the system time zone has changed since it was saved.
        let next = if plan.days == 0 {
            None
        } else {
            next(tx, plan.days, &plan.time, now)?
        };
        tx.execute(
            "UPDATE schedules SET next=?,enabled=? WHERE id=?",
            params![next, next.is_some(), id],
        )?;
        if blocked || now - at > GRACE {
            record(tx, id, "missed")?;
        } else if plan.provider.is_none() || plan.profile.as_deref().is_none_or(str::is_empty) {
            tx.execute("UPDATE schedules SET enabled=0,next=NULL WHERE id=?", [id])?;
            record(tx, id, "profileUnavailable")?;
        } else if let Some(run) = claim(tx, id)? {
            runs.push((run, plan));
        } else {
            record(tx, id, "busy")?;
        }
    }
    Ok(runs)
}

fn open_chat(db: &mut Connection, run: i64, plan: &Plan) -> Result<i64> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let chat = match plan.chat {
        Some(chat) => chat,
        None => {
            tx.execute("UPDATE settings SET revision=revision+1", [])?;
            tx.execute(
                "INSERT INTO chats(project,title)
                 VALUES(?,substr(?,1,80)||' · '||strftime('%Y-%m-%d %H:%M','now','localtime'))",
                params![plan.project, plan.name],
            )?;
            tx.last_insert_rowid()
        }
    };
    tx.execute(
        "UPDATE schedule_runs SET chat=? WHERE id=?",
        params![chat, run],
    )?;
    tx.commit()?;
    Ok(chat)
}

fn attempt(
    pool: &Pool,
    db: &mut Connection,
    run: i64,
    plan: &Plan,
) -> std::result::Result<(), &'static str> {
    let folder = workspace::effective_folder(db, plan.project, plan.chat).map_err(|e| match e {
        Error::Stale => "archived",
        _ => "storage",
    })?;
    folders::resolve(&folder).map_err(|_| "folder")?;
    let profile = plan.profile.as_deref().ok_or("forbidden")?;
    crate::profiles::check(
        db,
        plan.project,
        plan.provider.ok_or("profileUnavailable")?,
        profile,
    )
    .map_err(|_| "profileUnavailable")?;
    let chat = open_chat(db, run, plan).map_err(|_| "storage")?;
    let result = pool.launch(&Task {
        run: Some(run),
        effort: None,
        project: plan.project,
        chat,
        profile,
        provider: plan.provider.ok_or("forbidden")?,
        model: plan.model.as_deref(),
        access: plan.access,
        body: &plan.body,
    });
    if result.is_err() && plan.chat.is_none() {
        // Repeated failures must not fill the sidebar with empty conversations.
        let removed = db.execute(
            "DELETE FROM chats WHERE id=?1 AND NOT EXISTS(SELECT 1 FROM messages WHERE chat=?1)
             AND NOT EXISTS(SELECT 1 FROM drafts WHERE chat=?1)",
            [chat],
        );
        if removed == Ok(1) {
            let _ = db.execute("UPDATE settings SET revision=revision+1", []);
            pool.prune(db);
        }
    }
    result
}

fn launch(pool: Pool, run: i64, plan: Plan, lease: std::sync::Arc<std::fs::File>) {
    thread::spawn(move || {
        let _lease = lease;
        let Ok(mut db) = folders::data_dir().and_then(|dir| workspace::connection(&dir)) else {
            return;
        };
        if let Err(reason) = attempt(&pool, &mut db, run, &plan) {
            let _ = db.execute(
                "UPDATE schedule_runs SET status=? WHERE id=? AND status='starting'",
                params![reason, run],
            );
        }
    });
}

pub fn start(pool: &Pool) {
    // Allow headless startup, but never repeat a failed backup every two seconds.
    let mut first = true;
    pool.every(Duration::from_secs(2), move |pool| {
        let connect = if std::mem::take(&mut first) {
            workspace::connection
        } else {
            workspace::current_connection
        };
        let Ok(mut db) = folders::data_dir().and_then(|dir| connect(&dir)) else {
            return;
        };
        match crate::maintenance::work(&db) {
            Ok(lease) => {
                for (run, plan) in due(&mut db, false).unwrap_or_default() {
                    launch(pool.clone(), run, plan, lease.clone());
                }
            }
            Err(Error::Running) => {
                let _ = due(&mut db, true);
            }
            Err(_) => {}
        }
    });
}

fn list(db: &Connection, pool: &Pool) -> Result<Vec<Entry>> {
    let waiting = pool.waiting()?;
    let mut runs = db.prepare(
        "SELECT r.id,r.created,r.chat,CASE
            WHEN r.status='starting' AND r.created<unixepoch()-120 THEN 'interrupted'
            WHEN r.status!='sent' THEN r.status
            WHEN a.message IS NULL THEN 'removed'
            WHEN a.status='running' AND a.updated<unixepoch()-30 THEN 'interrupted'
            ELSE a.status END
         FROM schedule_runs r LEFT JOIN agent_replies a ON a.message=r.message
         WHERE r.schedule=? ORDER BY r.id DESC LIMIT 5",
    )?;
    let entries = db
        .prepare("SELECT * FROM schedules ORDER BY next IS NULL,next,id")?
        .query_map([], |r| {
            Ok(Entry {
                id: r.get("id")?,
                version: r.get("version")?,
                plan: plan(r)?,
                next: r.get("next")?,
                runs: Vec::new(),
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    entries
        .into_iter()
        .map(|mut entry| {
            entry.runs = runs
                .query_map([entry.id], |r| {
                    let mut run = Run {
                        id: r.get(0)?,
                        created: r.get(1)?,
                        chat: r.get(2)?,
                        status: r.get(3)?,
                    };
                    if run.status == "running" && run.chat.is_some_and(|c| waiting.contains(&c)) {
                        run.status = "waiting".into();
                    }
                    Ok(run)
                })?
                .collect::<rusqlite::Result<_>>()?;
            Ok(entry)
        })
        .collect()
}

fn apply(db: &mut Connection, pool: &Pool, request: Request) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let load = |(id, version): (i64, i64)| {
        tx.query_row(
            "SELECT * FROM schedules WHERE id=? AND version=?",
            [id, version],
            plan,
        )
        .optional()?
        .ok_or(Error::Stale)
    };
    let mut started = None;
    match request {
        Request::List => return Ok(()),
        Request::Save { entry, plan } => save(&tx, entry, &plan)?,
        Request::Enable { entry, value } => {
            let plan = load(entry)?;
            let next = if value {
                crate::profiles::check(
                    &tx,
                    plan.project,
                    plan.provider.ok_or(Error::Forbidden)?,
                    plan.profile.as_deref().ok_or(Error::Forbidden)?,
                )?;
                Some(next(&tx, plan.days, &plan.time, now(&tx)?)?.ok_or(Error::Invalid)?)
            } else {
                None
            };
            tx.execute(
                "UPDATE schedules SET version=version+1,enabled=?,next=? WHERE id=?",
                params![value, next, entry.0],
            )?;
        }
        Request::Remove { entry } => {
            load(entry)?;
            tx.execute("DELETE FROM schedules WHERE id=?", [entry.0])?;
        }
        Request::Run { entry } => {
            let plan = load(entry)?;
            crate::profiles::check(
                &tx,
                plan.project,
                plan.provider.ok_or(Error::Forbidden)?,
                plan.profile.as_deref().ok_or(Error::Forbidden)?,
            )?;
            started = Some((
                crate::maintenance::work(&tx)?,
                claim(&tx, entry.0)?.ok_or(Error::Running)?,
                plan,
            ));
        }
    }
    tx.commit()?;
    if let Some((lease, run, plan)) = started {
        launch(pool.clone(), run, plan, lease);
    }
    Ok(())
}

pub async fn handle(
    State(pool): State<Pool>,
    Json(request): Json<Request>,
) -> Result<Json<Vec<Entry>>> {
    tokio::task::spawn_blocking(move || {
        let mut db = workspace::connection(&folders::data_dir()?)?;
        apply(&mut db, &pool, request)?;
        list(&db, &pool).map(Json)
    })
    .await
    .map_err(|_| Error::Storage)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn occurrences_follow_local_weekdays_and_reject_invalid_times() {
        let db = Connection::open_in_memory().unwrap();
        let local = |at: i64| -> String {
            db.query_row(
                "SELECT strftime('%w %Y-%m-%d %H:%M',?,'unixepoch','localtime')",
                [at],
                |r| r.get(0),
            )
            .unwrap()
        };
        let at = |text: &str| -> i64 {
            db.query_row(
                "SELECT CAST(strftime('%s',?,'utc') AS INTEGER)",
                [text],
                |r| r.get(0),
            )
            .unwrap()
        };
        // 2026-12-28 is a Monday.
        let monday = at("2026-12-28 09:00");
        let find = |days, time, after| next(&db, days, time, after).unwrap().map(local);
        assert_eq!(
            find(127, "09:00", monday - 1).unwrap(),
            "1 2026-12-28 09:00"
        );
        assert_eq!(find(127, "09:00", monday).unwrap(), "2 2026-12-29 09:00");
        assert_eq!(find(1 << 1, "09:00", monday).unwrap(), "1 2027-01-04 09:00");
        assert_eq!(find(1, "00:05", monday).unwrap(), "0 2027-01-03 00:05");
        assert_eq!(
            find(0, "2026-12-28T09:00", monday - 1).unwrap(),
            "1 2026-12-28 09:00"
        );
        assert_eq!(find(0, "2026-12-28T09:00", monday), None);
        for (days, time) in [
            (127, "9:00"),
            (127, "24:00"),
            (127, "2026-12-28T09:00"),
            (128, "09:00"),
            (0, "09:00"),
            (0, "2026-02-31T09:00"),
            (0, "now"),
        ] {
            assert!(next(&db, days, time, monday).is_err(), "{days} {time}");
        }
    }
}
