use crate::workspace::{Error, Result};
use rusqlite::{Connection, OptionalExtension, Row, params};
use serde::Serialize;
use std::hash::{DefaultHasher, Hash, Hasher};

#[derive(Serialize, Hash)]
struct Item {
    id: i64,
    name: String,
}

fn item(row: &Row<'_>) -> rusqlite::Result<Item> {
    Ok(Item {
        id: row.get(0)?,
        name: row.get(1)?,
    })
}

#[derive(Serialize, Hash)]
struct Message {
    id: i64,
    body: String,
    created: i64,
    agent: bool,
}

#[derive(Serialize, Hash)]
pub struct View {
    name: String,
    manageable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    control: Option<serde_json::Value>,
    readable: bool,
    project: Option<Item>,
    chat: Option<Item>,
    entries: Vec<Item>,
    messages: Vec<Message>,
    older: bool,
    activity: Option<&'static str>,
}

impl View {
    pub fn response(
        mut self,
        agents: &crate::agent::Pool,
        manageable: bool,
        previous: Option<u64>,
    ) -> axum::response::Response {
        use axum::{Json, response::IntoResponse};
        if let Some(chat) = &self.chat
            && self.activity == Some("working")
        {
            self.activity = Some(agents.reader_activity(chat.id));
        }
        if let Some(chat) = &self.chat {
            agents.reader_open(chat.id);
        }
        self.manageable = manageable;
        if manageable && let Some(chat) = &self.chat {
            self.control = agents.device_view(chat.id);
        }
        let mut hash = DefaultHasher::new();
        self.hash(&mut hash);
        let revision = hash.finish();
        #[derive(Serialize)]
        struct Update {
            revision: String,
            #[serde(flatten)]
            view: Option<View>,
        }
        Json(Update {
            revision: revision.to_string(),
            view: (previous != Some(revision)).then_some(self),
        })
        .into_response()
    }
}

// Owner snapshots include paths, settings and archived records. Select only what the reader needs.
pub fn view(
    db: &Connection,
    name: String,
    readable: bool,
    project: Option<i64>,
    chat: Option<i64>,
    before: Option<i64>,
) -> Result<View> {
    let mut result = View {
        name,
        manageable: false,
        control: None,
        readable,
        project: None,
        chat: None,
        entries: Vec::new(),
        messages: Vec::new(),
        older: false,
        activity: None,
    };
    if !readable {
        if project.is_some() || chat.is_some() || before.is_some() {
            return Err(Error::Forbidden);
        }
        return Ok(result);
    }
    if chat.is_some() && project.is_none() || before.is_some() && chat.is_none() {
        return Err(Error::Invalid);
    }
    let Some(project) = project else {
        result.entries = db
            .prepare("SELECT id,name FROM projects WHERE archived=0 ORDER BY pinned DESC,id DESC")?
            .query_map([], item)?
            .collect::<rusqlite::Result<_>>()?;
        return Ok(result);
    };
    result.project = Some(db.query_row(
        "SELECT id,name FROM projects WHERE archived=0 AND id=?",
        [project],
        item,
    )?);
    let Some(chat) = chat else {
        result.entries = db
            .prepare("SELECT id,title FROM chats WHERE archived=0 AND project=? ORDER BY id DESC")?
            .query_map([project], item)?
            .collect::<rusqlite::Result<_>>()?;
        return Ok(result);
    };
    result.chat = Some(db.query_row(
        "SELECT id,title FROM chats WHERE archived=0 AND project=? AND id=?",
        params![project, chat],
        item,
    )?);
    result.activity = db.query_row(
        "SELECT a.status,a.updated>=unixepoch()-30 FROM messages m JOIN agent_replies a ON a.message=m.id
         WHERE m.chat=? ORDER BY m.id DESC LIMIT 1", [chat], |row| {
             Ok(match row.get::<_, String>(0)?.as_str() {
                 "running" if row.get(1)? => "working",
                 "complete" => "finished",
                 "cancelled" => "stopped",
                 _ => "failed",
             })
         }
    ).optional()?;
    let mut statement = db.prepare(
        "SELECT m.id,m.body,m.created,a.message IS NOT NULL FROM messages m
         LEFT JOIN agent_replies a ON a.message=m.id WHERE m.chat=? AND m.id<? ORDER BY m.id DESC LIMIT 51",
    )?;
    let mut rows = statement.query(params![chat, before.unwrap_or(i64::MAX)])?;
    let mut size = 0;
    while let Some(row) = rows.next()? {
        let body: String = row.get(1)?;
        size += body.len();
        if result.messages.len() == 50 || size > 1024 * 1024 && !result.messages.is_empty() {
            result.older = true;
            break;
        }
        result.messages.push(Message {
            id: row.get(0)?,
            body,
            created: row.get(2)?,
            agent: row.get(3)?,
        });
    }
    result.messages.reverse();
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reader_excludes_archived_and_unrelated_records_and_pages_without_gaps() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch(include_str!("agent.sql")).unwrap();
        db.execute_batch(
            "INSERT INTO projects(name,folder,shared,archived) VALUES('Active','private',0,0),('Hidden','private',0,1);
             INSERT INTO chats(project,title,archived) VALUES(1,'Visible',0),(1,'Hidden',1),(2,'Other',0);
             INSERT INTO messages(chat,body) VALUES(2,'Hidden'),(3,'Other');"
        ).unwrap();
        for n in 1..=51 {
            db.execute(
                "INSERT INTO messages(chat,body) VALUES(1,?)",
                [n.to_string()],
            )
            .unwrap();
        }
        let read = |project, chat, before| view(&db, "Browser".into(), true, project, chat, before);
        let projects = read(None, None, None).unwrap();
        assert_eq!(projects.entries.len(), 1);
        assert!(
            !serde_json::to_string(&projects)
                .unwrap()
                .contains("private")
        );
        assert_eq!(read(Some(1), None, None).unwrap().entries.len(), 1);
        for (project, chat) in [(1, 2), (1, 3), (2, 3)] {
            assert!(matches!(
                read(Some(project), Some(chat), None),
                Err(Error::Stale)
            ));
        }
        let page = read(Some(1), Some(1), None).unwrap();
        assert!(page.older);
        assert_eq!(page.messages.len(), 50);
        assert_eq!(page.messages[0].body, "2");
        let first = read(Some(1), Some(1), Some(page.messages[0].id)).unwrap();
        assert!(!first.older);
        assert_eq!(first.messages.len(), 1);
        assert_eq!(first.messages[0].body, "1");
    }
}
