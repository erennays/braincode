use crate::workspace::{Error, Result};
use serde::Serialize;
use std::{
    env, fs,
    path::{Path, PathBuf},
};

pub fn data_dir() -> Result<PathBuf> {
    if let Some(path) = env::var_os("BRAINCODE_DATA_DIR") {
        return Ok(path.into());
    }
    let home = env::home_dir().ok_or(Error::Storage)?;
    let base = if cfg!(windows) {
        env::var_os("LOCALAPPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("AppData/Local"))
    } else if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
    } else {
        env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".local/share"))
    };
    Ok(base.join("com.erennays.braincode"))
}

pub fn resolve(input: &str) -> Result<PathBuf> {
    let path = if input == "~" || input.starts_with("~/") || input.starts_with("~\\") {
        env::home_dir()
            .ok_or(Error::Folder)?
            .join(input.get(2..).unwrap_or(""))
    } else {
        PathBuf::from(input)
    };
    if !path.is_absolute() {
        return Err(Error::Folder);
    }
    let path = fs::canonicalize(path).map_err(|_| Error::Folder)?;
    fs::read_dir(&path).map_err(|_| Error::Folder)?;
    Ok(path)
}

pub fn printable(path: &Path) -> Result<String> {
    let text = path.to_str().ok_or(Error::Folder)?;
    #[cfg(windows)]
    if let Some(local) = text.strip_prefix(r"\\?\")
        && local.as_bytes().get(1) == Some(&b':')
    {
        return Ok(local.to_owned());
    }
    Ok(text.to_owned())
}

pub fn create(root: &Path, name: &str) -> Result<String> {
    let slug: String = name
        .chars()
        .map(|c| {
            if c.is_alphanumeric() || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    fs::create_dir_all(root).map_err(|_| Error::Folder)?;
    for n in 1..=1000 {
        let candidate = if n == 1 {
            root.join(&slug)
        } else {
            root.join(format!("{slug}-{n}"))
        };
        match fs::create_dir(&candidate) {
            Ok(()) => return printable(&candidate),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err(Error::Folder),
        }
    }
    Err(Error::Folder)
}

#[derive(Serialize)]
pub struct Listing {
    path: String,
    parent: Option<String>,
    children: Vec<String>,
}

pub fn browse(input: &str) -> Result<Listing> {
    let path = resolve(input)?;
    let mut children = Vec::new();
    for entry in fs::read_dir(&path).map_err(|_| Error::Folder)?.flatten() {
        if entry.file_type().is_ok_and(|kind| kind.is_dir())
            && let Ok(name) = entry.file_name().into_string()
        {
            children.push(name);
        }
    }
    children.sort_unstable();
    Ok(Listing {
        path: printable(&path)?,
        parent: path.parent().map(printable).transpose()?,
        children,
    })
}
