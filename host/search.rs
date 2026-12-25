use crate::{
    folders,
    workspace::{Error, Result},
};
use axum::Json;
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};

const LIMIT: usize = 40;

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Language {
    En,
    Tr,
}

#[derive(Deserialize)]
pub struct Query {
    query: String,
    language: Language,
}

#[derive(Serialize)]
struct Hit {
    project: i64,
    chat: i64,
    id: i64,
    before: String,
    matched: String,
    after: String,
    start: usize,
}

#[derive(Serialize)]
pub struct Page {
    hits: Vec<Hit>,
    more: bool,
}

fn fold(c: char, language: &Language) -> char {
    match (c, language) {
        ('I', Language::Tr) => 'ı',
        ('İ', _) => 'i',
        _ => c.to_lowercase().next().unwrap_or(c),
    }
}

fn search(db: &Connection, input: Query) -> Result<Page> {
    let term = input.query.trim();
    if term.is_empty() || term.chars().count() > 256 {
        return Err(Error::Invalid);
    }
    let normalize = |c| fold(c, &input.language);
    let needle: String = term.chars().map(normalize).collect();
    let mut statement = db.prepare(
        "SELECT c.project, c.id, m.id, m.body
         FROM messages m JOIN chats c ON c.id=m.chat JOIN projects p ON p.id=c.project
         WHERE c.archived=0 AND p.archived=0 ORDER BY m.id DESC",
    )?;
    let mut rows = statement.query([])?;
    let mut hits = Vec::new();
    while let Some(row) = rows.next()? {
        let body: String = row.get(3)?;
        let folded: String = body.chars().map(normalize).collect();
        let Some(offset) = folded.find(&needle) else {
            continue;
        };
        if hits.len() == LIMIT {
            return Ok(Page { hits, more: true });
        }
        // Map the normalized match back to original text and browser UTF-16 indices.
        let skip = folded[..offset].chars().count();
        let start = body.char_indices().nth(skip).ok_or(Error::Invalid)?.0;
        let prefix = &body[..start];
        let mut rest = body[start..].chars();
        let matched = rest.by_ref().take(term.chars().count()).collect();
        hits.push(Hit {
            project: row.get(0)?,
            chat: row.get(1)?,
            id: row.get(2)?,
            before: prefix.chars().skip(skip.saturating_sub(28)).collect(),
            matched,
            after: rest.take(64).collect(),
            start: prefix.encode_utf16().count(),
        });
    }
    Ok(Page { hits, more: false })
}

pub async fn messages(Json(query): Json<Query>) -> Result<Json<Page>> {
    tokio::task::spawn_blocking(move || {
        let db = Connection::open_with_flags(
            folders::data_dir()?.join("workspace.sqlite3"),
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )?;
        search(&db, query).map(Json)
    })
    .await
    .map_err(|_| Error::Storage)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_turkish_text_and_bounds_the_result_page() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch(
            "INSERT INTO projects(name,folder,shared) VALUES('A','.',0);
            INSERT INTO chats(project,title) VALUES(1,'Test');",
        )
        .unwrap();
        for _ in 0..=LIMIT {
            db.execute(
                "INSERT INTO messages(chat, body) VALUES(1,'🚀 İZMİR IŞIK %_')",
                [],
            )
            .unwrap();
        }
        let query = |q: &str| {
            search(
                &db,
                Query {
                    query: q.into(),
                    language: Language::Tr,
                },
            )
            .unwrap()
        };
        let page = query("ışık");
        assert!(page.more);
        assert_eq!(page.hits.len(), LIMIT);
        assert_eq!(page.hits[0].start, 9);
        assert_eq!(page.hits[0].matched, "IŞIK");
        assert_eq!(query("izmir").hits[0].start, 3);
        assert_eq!(query("%_").hits[0].matched, "%_");
        assert!(query("isik").hits.is_empty());
    }
}
