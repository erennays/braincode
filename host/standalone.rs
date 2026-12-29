//! A reserved group with no usable root. Each conversation owns one checkout.
use crate::{
    brain, folders,
    workspace::{Error, Result},
};
use rusqlite::Connection;
use std::{
    fs,
    path::{Path, PathBuf},
};

// SQLite allocates positive project IDs.
pub const GROUP: i64 = -1;

fn root(data: &Path) -> Result<PathBuf> {
    Ok(fs::canonicalize(data)
        .map_err(|_| Error::Folder)?
        .join("conversations"))
}

pub fn separate(folder: &Path) -> Result<()> {
    let private = root(&folders::data_dir()?)?;
    if folder.starts_with(&private) {
        return Err(Error::Forbidden);
    }
    Ok(())
}

pub fn create(db: &Connection, data: &Path, chat: i64) -> Result<()> {
    let base = root(data)?;
    brain::outside(db, &base)?;
    if !base.exists() {
        fs::create_dir(&base).map_err(|_| Error::Folder)?;
    }
    if fs::canonicalize(&base).ok().as_ref() != Some(&base) {
        return Err(Error::Forbidden);
    }
    let path = base.join(format!(
        "{chat}-{:016x}",
        getrandom::u64().map_err(|_| Error::Storage)?
    ));
    let folder = folders::printable(&path)?;
    db.execute(
        "INSERT INTO checkouts(chat,folder,base) VALUES(?,?,'')",
        (chat, folder),
    )?;
    fs::create_dir(&path).map_err(|_| Error::Folder)?;
    Ok(())
}

pub fn check(db: &Connection, folder: &str) -> Result<PathBuf> {
    let path = folders::resolve(folder)?;
    if path.parent() != Some(root(&folders::data_dir()?)?.as_path())
        || folders::printable(&path)? != folder
    {
        return Err(Error::Forbidden);
    }
    brain::outside(db, &path)?;
    Ok(path)
}
