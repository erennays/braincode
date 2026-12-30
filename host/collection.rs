use crate::{
    catalog::{descriptor, valid},
    files, folders,
    workspace::{Error, Result},
};
use axum::Json;
use serde::{Deserialize, Serialize};
use std::{
    env, fs,
    io::{self, Read},
    path::{Path, PathBuf},
    sync::Mutex,
};

pub fn root() -> Result<PathBuf> {
    let data = folders::data_dir()?
        .canonicalize()
        .map_err(|_| Error::Folder)?;
    match fs::create_dir(data.join("skills")) {
        Ok(()) => (),
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => (),
        Err(_) => return Err(Error::Folder),
    }
    files::resolve(&data, "skills")
}

pub fn readable(path: &str) -> bool {
    let Ok(root) = root() else { return false };
    Path::new(path).is_absolute()
        && fs::canonicalize(path).is_ok_and(|p| p.starts_with(root) && p.is_file())
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Discover,
    Inspect {
        path: String,
    },
    Copy {
        source: String,
        name: String,
        replace: bool,
    },
    Remove {
        name: String,
        confirmed: bool,
    },
}

#[derive(Serialize)]
pub struct Source {
    display: String,
    name: String,
    source: String,
    description: String,
    exists: bool,
}

fn inspect(path: &Path, name: &str, collection: &Path) -> Option<Source> {
    if !valid(name) || !files::valid(name) {
        return None;
    }
    let real = path.canonicalize().ok()?;
    if real.starts_with(collection) || collection.starts_with(&real) {
        return None;
    }
    Some(Source {
        name: name.into(),
        display: display(&folders::printable(&real).ok()?),
        source: folders::printable(&real).ok()?,
        description: descriptor(&real, "SKILL.md")?,
        exists: collection.join(name).try_exists().ok()?,
    })
}

fn discover(collection: &Path) -> Result<Vec<Source>> {
    let home = env::home_dir().ok_or(Error::Folder)?;
    let mut found = vec![];
    for dir in [
        env::var_os("CLAUDE_CONFIG_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".claude")),
        env::var_os("CODEX_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".codex")),
        home.join(".agents"),
    ] {
        let Ok(entries) = fs::read_dir(dir.join("skills")) else {
            continue;
        };
        for entry in entries.flatten().take(1024) {
            if let Some(name) = entry.file_name().to_str()
                && let Some(item) = inspect(&entry.path(), name, collection)
            {
                found.push(item)
            }
        }
    }
    found.sort_by(|a, b| (&a.name, &a.source).cmp(&(&b.name, &b.source)));
    found.dedup_by(|a, b| a.name == b.name && a.source == b.source);
    Ok(found)
}

// Reject nested links and special files. Bound the stream even if a file grows during copying.
fn copy_tree(
    from: &Path,
    to: &Path,
    left: &mut usize,
    bytes: &mut u64,
    depth: usize,
) -> io::Result<()> {
    if depth > 24 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    fs::create_dir(to)?;
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        *left = left.checked_sub(1).ok_or(io::ErrorKind::InvalidData)?;
        let path = entry.path();
        let dest = to.join(entry.file_name());
        let kind = entry.file_type()?;
        if path.canonicalize()? != path {
            return Err(io::ErrorKind::InvalidData.into());
        }
        if kind.is_dir() {
            copy_tree(&path, &dest, left, bytes, depth + 1)?
        } else if kind.is_file() {
            let file = fs::File::open(path)?;
            if file.metadata()?.len() > *bytes {
                return Err(io::ErrorKind::InvalidData.into());
            }
            let mut out = fs::File::create_new(dest)?;
            let size = io::copy(&mut file.take(*bytes + 1), &mut out)?;
            *bytes = bytes.checked_sub(size).ok_or(io::ErrorKind::InvalidData)?;
        } else {
            return Err(io::ErrorKind::InvalidData.into());
        }
    }
    Ok(())
}

fn run(action: Action) -> Result<Vec<Source>> {
    static LOCK: Mutex<()> = Mutex::new(());
    let _lock = LOCK.lock().map_err(|_| Error::Storage)?;
    let collection = root()?;
    match action {
        Action::Discover => return discover(&collection),
        Action::Inspect { path } => {
            let real = folders::resolve(&path)?;
            let name = Path::new(&path)
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or(Error::Invalid)?;
            let item = inspect(&real, name, &collection).ok_or(Error::Invalid)?;
            return Ok(vec![item]);
        }
        Action::Remove {
            name,
            confirmed: true,
        } if valid(&name) => {
            let old = files::resolve(&collection, &name)?;
            fs::remove_dir_all(old).map_err(|_| Error::Folder)?;
        }
        Action::Copy {
            source,
            name,
            replace,
        } if valid(&name) => {
            let real = folders::resolve(&source)?;
            if folders::printable(&real)? != source || inspect(&real, &name, &collection).is_none()
            {
                return Err(Error::Invalid);
            }
            let dest = collection.join(&name);
            let exists = dest.symlink_metadata().is_ok();
            if exists && (!replace || !files::resolve(&collection, &name)?.is_dir()) {
                return Err(Error::Stale);
            }
            let stage = collection.join(format!(
                ".stage-{}",
                getrandom::u64().map_err(|_| Error::Storage)?
            ));
            fs::create_dir(&stage).map_err(|_| Error::Folder)?;
            let next = stage.join("new");
            let old = stage.join("old");
            let result = (|| {
                copy_tree(&real, &next, &mut 512, &mut (16 * 1024 * 1024), 0)
                    .map_err(|_| Error::Invalid)?;
                descriptor(&next, "SKILL.md").ok_or(Error::Invalid)?;
                if exists {
                    fs::rename(&dest, &old).map_err(|_| Error::Folder)?
                }
                if fs::rename(&next, &dest).is_err() {
                    if exists {
                        fs::rename(&old, &dest).map_err(|_| Error::Storage)?
                    }
                    return Err(Error::Folder);
                }
                Ok(())
            })();
            if result.is_ok() || !old.exists() {
                let _ = fs::remove_dir_all(stage);
            }
            result?;
        }
        _ => return Err(Error::Invalid),
    }
    Ok(vec![])
}

pub async fn handle(Json(action): Json<Action>) -> Result<Json<Vec<Source>>> {
    tokio::task::spawn_blocking(move || run(action).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}

pub fn display(path: &str) -> String {
    env::home_dir()
        .and_then(|home| {
            Path::new(path)
                .strip_prefix(home)
                .ok()
                .map(|p| format!("~/{}", p.display()))
        })
        .unwrap_or_else(|| path.into())
}
