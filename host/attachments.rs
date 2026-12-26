use crate::{
    folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const MAX_FILES: usize = 8;
const MAX_IMAGE: usize = 6 * 1024 * 1024;
const MAX_TEXT: usize = 256 * 1024;
/// Leaves room for the encoded files and the message itself.
pub const MAX_REQUEST: usize = 24 * 1024 * 1024;

/// Images carry Base64 and text files carry their text.
#[derive(Clone, Serialize, Deserialize)]
pub struct Attachment {
    pub name: String,
    pub mime: String,
    pub data: String,
}

impl Attachment {
    pub fn image(&self) -> bool {
        self.mime != "text/plain"
    }

    fn valid(&self) -> bool {
        let name = !self.name.trim().is_empty()
            && self.name.chars().count() <= 200
            && !self.name.contains(['/', '\\', '"', '<', '>'])
            && !self.name.chars().any(char::is_control);
        // The first bytes of each format always encode to the same prefix.
        let prefix = match self.mime.as_str() {
            "text/plain" => return name && self.data.len() <= MAX_TEXT,
            "image/png" => "iVBORw0KGgo",
            "image/jpeg" => "/9j/",
            "image/gif" => "R0lGOD",
            "image/webp" => "UklGR",
            _ => return false,
        };
        let content = self.data.trim_end_matches('=');
        name && self.data.starts_with(prefix)
            && self.data.len() <= MAX_IMAGE
            && self.data.len().is_multiple_of(4)
            && self.data.len() - content.len() <= 2
            && content
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'/'))
    }
}

pub fn check(files: &[Attachment]) -> Result<()> {
    let total: usize = files.iter().map(|f| f.data.len()).sum();
    if files.len() <= MAX_FILES
        && total <= MAX_REQUEST - 1024 * 1024
        && files.iter().all(Attachment::valid)
    {
        Ok(())
    } else {
        Err(Error::Invalid)
    }
}

/// Text files travel inside the message, so every agent can read them without file access.
pub fn text(body: &str, files: &[Attachment]) -> String {
    let mut text = body.to_owned();
    for file in files.iter().filter(|f| !f.image()) {
        if !text.is_empty() {
            text += "\n\n";
        }
        text += &format!(
            "<attachment name=\"{}\">\n{}\n</attachment>",
            file.name, file.data
        );
    }
    text
}

pub fn save(db: &Connection, message: i64, files: &[Attachment]) -> Result<()> {
    for file in files {
        db.execute(
            "INSERT INTO attachments(message,name,mime,data) VALUES(?,?,?,?)",
            params![message, file.name, file.mime, file.data],
        )?;
    }
    Ok(())
}

/// Lists names only. The content loads when the conversation shows it.
pub fn list(db: &Connection, chat: i64) -> Result<Vec<(i64, Value)>> {
    Ok(db
        .prepare(
            "SELECT a.message,a.id,a.name,a.mime FROM attachments a
            JOIN messages m ON m.id=a.message WHERE m.chat=? ORDER BY a.id",
        )?
        .query_map([chat], |r| {
            Ok((
                r.get(0)?,
                json!({"id":r.get::<_, i64>(1)?,"name":r.get::<_, String>(2)?,"mime":r.get::<_, String>(3)?}),
            ))
        })?
        .collect::<rusqlite::Result<_>>()?)
}

#[derive(Deserialize)]
pub struct Request {
    chat: i64,
    id: i64,
}

pub async fn handle(Json(request): Json<Request>) -> Result<Json<Attachment>> {
    tokio::task::spawn_blocking(move || {
        let db = workspace::connection(&folders::data_dir()?)?;
        Ok(Json(db.query_row(
            "SELECT a.name,a.mime,a.data FROM attachments a JOIN messages m ON m.id=a.message
            WHERE a.id=? AND m.chat=?",
            [request.id, request.chat],
            |r| {
                Ok(Attachment {
                    name: r.get(0)?,
                    mime: r.get(1)?,
                    data: r.get(2)?,
                })
            },
        )?))
    })
    .await
    .map_err(|_| Error::Storage)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_declared_image_formats_and_plain_names_pass() {
        let file = |name: &str, mime: &str, data: &str| Attachment {
            name: name.into(),
            mime: mime.into(),
            data: data.into(),
        };
        assert!(check(&[file("a.png", "image/png", "iVBORw0KGgo=")]).is_ok());
        for bad in [
            file("a.png", "image/jpeg", "iVBORw0KGgo="),
            file("a.png", "image/png", "iVBORw0KGgo"),
            file("a.png", "image/png", "iVBORw0KGgo\"AAA="),
            file("a.svg", "image/svg+xml", "PHN2Zz4="),
            file("../a", "text/plain", "text"),
            file("a\"b", "text/plain", "text"),
            file("a", "text/plain", &"x".repeat(MAX_TEXT + 1)),
        ] {
            assert!(check(&[bad]).is_err());
        }
        let note = file("a.txt", "text/plain", "one");
        assert!(check(&vec![note.clone(); MAX_FILES + 1]).is_err());
        assert_eq!(
            text("Hi", &[note]),
            "Hi\n\n<attachment name=\"a.txt\">\none\n</attachment>"
        );
    }
}
