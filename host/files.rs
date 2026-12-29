use crate::{
    folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Read, Write as _},
    path::{Path, PathBuf},
    sync::Mutex,
};

const PREVIEW_LIMIT: u64 = 256 * 1024;
const ENTRY_LIMIT: usize = 2000;
const NAME_LIMIT: usize = 60;

#[derive(Deserialize)]
pub struct Request {
    project: i64,
    chat: Option<i64>,
    folder: String,
    path: String,
    hidden: bool,
    query: Option<String>,
    /// Finds files by path and leaves their contents alone.
    #[serde(default)]
    names: bool,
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

/// Matches in the file name come before matches in its folders, then shorter paths win.
fn rank(path: &str, words: &[&str]) -> Option<(u8, usize)> {
    let path = path.to_lowercase();
    let name = path.rsplit('/').next()?;
    if !words.iter().all(|word| path.contains(word)) {
        return None;
    }
    let place = if words.first().is_some_and(|word| name.starts_with(word)) {
        0
    } else if words.iter().any(|word| name.contains(word)) {
        1
    } else {
        2
    };
    Some((place, path.len()))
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
    } else if input.names {
        50_000
    } else {
        10_000
    };
    let words: Vec<_> = query.split_whitespace().collect();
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
                if input.names {
                    if !kind.is_file() || rank(&path, &words).is_none() {
                        continue;
                    }
                } else if !name.to_lowercase().contains(&query) {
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
    if input.names {
        entries.sort_by_cached_key(|entry| (rank(&entry.path, &words), entry.path.clone()));
        limited |= entries.len() > NAME_LIMIT;
        entries.truncate(NAME_LIMIT);
        return Ok(View::List { entries, limited });
    }
    entries.sort_by(|a, b| {
        b.directory
            .cmp(&a.directory)
            .then_with(|| a.path.cmp(&b.path))
    });
    Ok(View::List { entries, limited })
}

/// Two copies of the largest file, with room for JSON escapes.
pub const MAX_WRITE: usize = 4 * 1024 * 1024;

#[derive(Deserialize)]
pub struct Write {
    project: i64,
    chat: Option<i64>,
    folder: String,
    path: String,
    /// What the editor showed first. A file that no longer matches is left alone.
    before: String,
    text: String,
}

fn save(input: Write) -> Result<()> {
    let root = project_root(input.project, input.chat, &input.folder)?;
    let file = resolve(&root, &input.path)?;
    if input.text.len() as u64 > PREVIEW_LIMIT || input.text.contains('\0') {
        return Err(Error::Invalid);
    }
    let same = || {
        resolve(&root, &input.path).is_ok_and(|now| now == file)
            && matches!(preview(&file), Ok(View::Text { text }) if text == input.before)
    };
    if !same() {
        return Err(Error::Stale);
    }
    replace(&file, &input.text, || Ok(same()))
}

static REPLACING: Mutex<()> = Mutex::new(());

/// Writes a finished copy beside the file, so a full disk cannot leave half of it.
/// `unchanged` runs again right before the copy takes the place of the file.
pub(crate) fn replace(
    target: &Path,
    text: &str,
    unchanged: impl FnOnce() -> Result<bool>,
) -> Result<()> {
    let permissions = target.metadata().map_err(|_| Error::Folder)?.permissions();
    if permissions.readonly() {
        return Err(Error::Forbidden);
    }
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let temp = target.with_file_name(format!(
        ".braincode-{:016x}.tmp",
        getrandom::u64().map_err(|_| Error::Storage)?
    ));
    let mut file = options.open(&temp).map_err(|_| Error::Folder)?;
    let result = (|| {
        file.write_all(text.as_bytes())
            .and_then(|_| file.set_permissions(permissions))
            .and_then(|_| file.sync_all())
            .map_err(|_| Error::Storage)?;
        drop(file);
        // Two writers must not both find the old text and then replace it.
        let _one = REPLACING.lock().unwrap_or_else(|e| e.into_inner());
        if !unchanged()? {
            return Err(Error::Stale);
        }
        fs::rename(&temp, target).map_err(|_| Error::Folder)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

pub async fn write(Json(input): Json<Write>) -> Result<Json<bool>> {
    tokio::task::spawn_blocking(move || save(input).map(|()| Json(true)))
        .await
        .map_err(|_| Error::Storage)?
}

pub async fn handle(Json(input): Json<Request>) -> Result<Json<View>> {
    tokio::task::spawn_blocking(move || view(input).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}
