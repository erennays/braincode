use super::{Error, Json, Pool, Result, State, folders, workspace};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Deserialize)]
pub struct Read {
    #[serde(default)]
    seen: Vec<(i64, i64)>,
    window: Option<String>,
    #[serde(default)]
    hidden: bool,
    #[serde(default)]
    open: Vec<i64>,
}

#[derive(Serialize)]
pub struct Activity {
    message: i64,
    status: &'static str,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum Poll {
    Window {
        activity: HashMap<i64, Activity>,
        revision: i64,
    },
    Legacy(HashMap<i64, Activity>),
}

pub async fn poll(State(pool): State<Pool>, Json(input): Json<Read>) -> Result<Json<Poll>> {
    tokio::task::spawn_blocking(move || {
        if input.seen.len() > 2
            || input.open.len() > 2
            || input.window.as_ref().is_some_and(|s| s.len() != 36)
        {
            return Err(Error::Invalid);
        }
        let tracked = input.window.is_some();
        if let Some(window) = input.window {
            let mut state = pool.0.lock().map_err(|_| Error::Agent)?;
            state.idle.report(window, input.open, input.hidden);
            if input.hidden {
                return Ok(Json(Poll::Window {
                    activity: HashMap::new(),
                    revision: state.idle.revision,
                }));
            }
        }
        let db = workspace::connection(&folders::data_dir()?)?;
        // Acknowledge only a terminal reply the owner actually rendered, even across a racing send.
        for (chat, message) in input.seen {
            db.execute(
                "INSERT INTO chat_activity(chat,seen)
                 SELECT m.chat,m.id FROM messages m JOIN agent_replies a ON a.message=m.id
                 WHERE m.chat=? AND m.id=? AND (a.status!='running' OR a.updated<unixepoch()-30)
                 ON CONFLICT(chat) DO UPDATE SET seen=excluded.seen WHERE seen<excluded.seen",
                params![chat, message],
            )?;
            db.execute(
                "DELETE FROM shelf WHERE chat=? AND latest<=? AND kind!='settled'
                 AND (until IS NULL OR until<=unixepoch())",
                params![chat, message],
            )?;
        }
        let mut result = HashMap::new();
        let mut query = db.prepare(
            "SELECT h.chat,h.latest,h.kind FROM shelf h JOIN chats c ON c.id=h.chat
             JOIN projects p ON p.id=c.project WHERE c.archived=0 AND p.archived=0
             AND h.kind!='settled' AND (h.until IS NULL OR h.until<=unixepoch())
             AND h.latest=coalesce((SELECT max(id) FROM messages WHERE chat=c.id),0)",
        )?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            let status = if row.get::<_, String>(2)? == "unread" {
                "unread"
            } else {
                "due"
            };
            let message = row.get(1)?;
            result.insert(row.get(0)?, Activity { message, status });
        }
        drop(rows);
        drop(query);
        let mut query = db.prepare(
            "SELECT c.id,a.message,a.status,a.updated>=unixepoch()-30
             FROM chats c JOIN projects p ON p.id=c.project
             LEFT JOIN chat_activity s ON s.chat=c.id
             JOIN agent_replies a ON a.message=(SELECT max(id) FROM messages WHERE chat=c.id)
             WHERE c.archived=0 AND p.archived=0 AND a.message>coalesce(s.seen,0)
               AND a.status!='cancelled'",
        )?;
        let mut rows = query.query([])?;
        while let Some(row) = rows.next()? {
            let status = match row.get::<_, String>(2)?.as_str() {
                "running" if row.get(3)? => "working",
                "complete" => "finished",
                _ => "failed",
            };
            result.insert(
                row.get(0)?,
                Activity {
                    message: row.get(1)?,
                    status,
                },
            );
        }
        drop(rows);
        drop(query);
        let state = pool.0.lock().map_err(|_| Error::Agent)?;
        for (&chat, session) in &state.sessions {
            let status = match session.status.phase {
                "connecting" => "working",
                "running" if session.control.needs_input() => "question",
                "running" if session.control.needs_approval() => "approval",
                "running" => "working",
                _ => continue,
            };
            result
                .entry(chat)
                .or_insert(Activity { message: 0, status })
                .status = status;
        }
        Ok(Json(if tracked {
            Poll::Window {
                activity: result,
                revision: state.idle.revision,
            }
        } else {
            Poll::Legacy(result)
        }))
    })
    .await
    .map_err(|_| Error::Storage)?
}
