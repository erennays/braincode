use crate::{
    folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

const PREVIEW_LIMIT: u64 = 256 * 1024;
const ENTRY_LIMIT: usize = 2000;

#[derive(Deserialize)]
pub struct Request {
    project: i64,
    chat: Option<i64>,
    folder: String,
    path: String,
    hidden: bool,
    query: Option<String>,
}

#[derive(Serialize)]
pub struct Entry {
    path: String,
    directory: bool,
    line: Option<usize>,
}

#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum View {
    List { entries: Vec<Entry>, limited: bool },
    Text { text: String },
    Binary,
    Large,
}

pub fn project_root(project: i64, chat: Option<i64>, expected: &str) -> Result<PathBuf> {
    let db = workspace::connection(&folders::data_dir()?)?;
    let folder = workspace::effective_folder(&db, project, chat)?;
    if folder != expected {
        return Err(Error::Stale);
    }
    let root = folders::resolve(&folder)?;
    if folders::printable(&root)? != folder {
        return Err(Error::Folder);
    }
    Ok(root)
}

pub(crate) fn valid(name: &str) -> bool {
    !name.is_empty()
        && !matches!(name, "." | "..")
        && !name.eq_ignore_ascii_case(".git")
        && !name.contains(['/', '\\', ':', '\0'])
}

pub(crate) fn resolve(root: &Path, path: &str) -> Result<PathBuf> {
    let mut file = root.to_owned();
    if !path.is_empty() {
        for name in path.split('/') {
            if !valid(name) {
                return Err(Error::Invalid);
            }
            file.push(name);
            let meta = fs::symlink_metadata(&file).map_err(|_| Error::Folder)?;
            if !meta.is_file() && !meta.is_dir() {
                return Err(Error::Folder);
            }
            let real = fs::canonicalize(&file).map_err(|_| Error::Folder)?;
            if !real.starts_with(root) || real != file {
                return Err(Error::Folder);
            }
        }
    }
    Ok(file)
}

fn preview(file: &Path) -> Result<View> {
    let meta = fs::symlink_metadata(file).map_err(|_| Error::Folder)?;
    if !meta.is_file() {
        return Err(Error::Folder);
    }
    if meta.len() > PREVIEW_LIMIT {
        return Ok(View::Large);
    }
    let mut bytes = Vec::new();
    fs::File::open(file)
        .and_then(|f| f.take(PREVIEW_LIMIT + 1).read_to_end(&mut bytes))
        .map_err(|_| Error::Folder)?;
    if bytes.len() as u64 > PREVIEW_LIMIT {
        return Ok(View::Large);
    }
    Ok(match String::from_utf8(bytes) {
        Ok(text) if !text.contains('\0') => View::Text { text },
        _ => View::Binary,
    })
}

fn view(input: Request) -> Result<View> {
    let root = project_root(input.project, input.chat, &input.folder)?;
    let file = resolve(&root, &input.path)?;
    if !file.is_dir() {
        return preview(&file);
    }
    let query = input.query.unwrap_or_default().trim().to_lowercase();
    if query.len() > 512 {
        return Err(Error::Invalid);
    }
    let mut todo = vec![(file, input.path.clone())];
    let mut entries = Vec::new();
    let mut remaining = if query.is_empty() {
        ENTRY_LIMIT
    } else {
        10_000
    };
    let mut budget = 16_u64 * 1024 * 1024;
    let mut limited = false;
    'walk: while let Some((dir, prefix)) = todo.pop() {
        let Ok(children) = fs::read_dir(&dir) else {
            if prefix == input.path {
                return Err(Error::Folder);
            }
            limited = true;
            continue;
        };
        for item in children.flatten() {
            if remaining == 0 || entries.len() >= ENTRY_LIMIT {
                limited = true;
                break 'walk;
            }
            remaining -= 1;
            let Ok(name) = item.file_name().into_string() else {
                continue;
            };
            if !valid(&name)
                || (!input.hidden
                    && (name.starts_with('.')
                        || matches!(name.as_str(), "target" | "node_modules" | "dist")))
            {
                continue;
            }
            let Ok(kind) = item.file_type() else { continue };
            if !kind.is_file() && !kind.is_dir() {
                continue;
            }
            let path = if prefix.is_empty() {
                name.clone()
            } else {
                format!("{prefix}/{name}")
            };
            let mut line = None;
            if !query.is_empty() {
                if kind.is_dir()
                    && let Ok(child) = resolve(&root, &path)
                {
                    todo.push((child, path.clone()));
                }
                if !name.to_lowercase().contains(&query) {
                    if !kind.is_file() {
                        continue;
                    }
                    let Ok(len) = item.metadata().map(|m| m.len()) else {
                        continue;
                    };
                    if len > PREVIEW_LIMIT {
                        continue;
                    }
                    if len > budget {
                        limited = true;
                        continue;
                    }
                    budget -= len;
                    let Ok(source) = resolve(&root, &path) else {
                        continue;
                    };
                    let Ok(View::Text { text }) = preview(&source) else {
                        continue;
                    };
                    let Some(n) = text.lines().position(|l| l.to_lowercase().contains(&query))
                    else {
                        continue;
                    };
                    line = Some(n + 1);
                }
            }
            entries.push(Entry {
                path,
                directory: kind.is_dir(),
                line,
            });
        }
    }
    entries.sort_by(|a, b| {
        b.directory
            .cmp(&a.directory)
            .then_with(|| a.path.cmp(&b.path))
    });
    Ok(View::List { entries, limited })
}

pub async fn handle(Json(input): Json<Request>) -> Result<Json<View>> {
    tokio::task::spawn_blocking(move || view(input).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}
