use crate::{
    files, folders, git,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::{Connection, TransactionBehavior, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};

const FILE_LIMIT: u64 = 256 * 1024;
const TOTAL_LIMIT: usize = 16 * 1024 * 1024;

pub struct Capture {
    head: String,
    files: BTreeMap<String, (String, bool)>,
    partial: bool,
    listed: HashSet<String>,
}

fn exclusive(db: &Connection, project: i64, folder: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM projects p WHERE p.id=?1 AND p.shared=0 AND p.archived=0
         AND (p.folder=?2 OR EXISTS(SELECT 1 FROM checkouts w JOIN chats c ON c.id=w.chat WHERE c.project=p.id AND w.folder=?2)))
         AND (SELECT count(*) FROM projects WHERE folder=?2)+(SELECT count(*) FROM checkouts WHERE folder=?2)=1",
        params![project, folder],
        |r| r.get(0),
    )?)
}

pub fn begin(db: &Connection, project: i64, id: i64, folder: &str) -> Result<()> {
    if !Path::new(folder).join(".git").exists() || !exclusive(db, project, folder)? {
        return Ok(());
    }
    // Two overlapping turns cannot reliably attribute edits to either agent.
    let overlap = db.execute(
        "UPDATE checkpoints SET state='unavailable' WHERE folder=?
        AND message IN (SELECT message FROM agent_replies WHERE status='running' AND updated>=unixepoch()-30)",
        [folder])?;
    db.execute(
        "INSERT INTO checkpoints(message,folder,state) VALUES(?,?,?)",
        params![
            id,
            folder,
            if overlap == 0 {
                "capturing"
            } else {
                "unavailable"
            }
        ],
    )?;
    Ok(())
}

fn repository(folder: &str) -> Result<PathBuf> {
    let root = folders::resolve(folder)?;
    if folders::printable(&root)? != folder
        || !root
            .join(".git")
            .symlink_metadata()
            .is_ok_and(|m| m.is_dir() || m.is_file())
    {
        return Err(Error::Folder);
    }
    Ok(root)
}

fn head(root: &Path) -> Result<String> {
    let branch = git::run(root, &["symbolic-ref", "-q", "HEAD"]).unwrap_or_default();
    let revision = git::run(root, &["rev-parse", "--verify", "HEAD"]);
    if revision.is_err() && branch.is_empty() {
        return Err(Error::Git);
    }
    Ok(format!("{branch}{}", revision.unwrap_or_default()))
}

fn read(root: &Path, path: &str) -> Result<(String, bool)> {
    let file = files::resolve(root, path)?;
    let meta = file.symlink_metadata().map_err(|_| Error::Folder)?;
    if !meta.is_file() || meta.len() > FILE_LIMIT {
        return Err(Error::Invalid);
    }
    #[cfg(unix)]
    let executable = {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o100 != 0
    };
    #[cfg(not(unix))]
    let executable = false;
    let mut text = String::new();
    fs::File::open(file)
        .and_then(|f| f.take(FILE_LIMIT + 1).read_to_string(&mut text))
        .map_err(|_| Error::Folder)?;
    if text.len() as u64 > FILE_LIMIT || text.contains('\0') {
        return Err(Error::Invalid);
    }
    Ok((text, executable))
}

pub fn capture(db: &Connection, project: i64, id: i64, folder: &str) -> Option<Capture> {
    let active: bool = db
        .query_row(
            "SELECT state='capturing' FROM checkpoints WHERE message=?",
            [id],
            |r| r.get(0),
        )
        .ok()?;
    if !active || !exclusive(db, project, folder).ok()? {
        return None;
    }
    let root = repository(folder).ok()?;
    let mut snapshot = Capture {
        head: head(&root).ok()?,
        files: BTreeMap::new(),
        partial: false,
        listed: HashSet::new(),
    };
    let paths = git::run(
        &root,
        &[
            "ls-files",
            "-z",
            "--cached",
            "--others",
            "--exclude-standard",
        ],
    )
    .ok()?;
    snapshot.listed = paths.split_terminator('\0').map(str::to_owned).collect();
    let mut remaining = TOTAL_LIMIT;
    let deadline = Instant::now() + Duration::from_secs(2);
    for (i, path) in paths.split_terminator('\0').enumerate() {
        if i >= 10000 || remaining == 0 || Instant::now() >= deadline {
            snapshot.partial = true;
            break;
        }
        if path.contains('\u{fffd}')
            || path.split('/').any(|s| {
                let lower = s.to_ascii_lowercase();
                let s = lower.as_str();
                s.starts_with(".env") || s == ".ssh" || s.ends_with(".pem") || s.ends_with(".key")
            })
        {
            snapshot.partial = true;
            continue;
        }
        match read(&root, path) {
            Ok(file) if file.0.len() <= remaining => {
                remaining -= file.0.len();
                snapshot.files.insert(path.to_owned(), file);
            }
            _ => snapshot.partial = true,
        }
    }
    Some(snapshot)
}

pub fn finish(db: &mut Connection, project: i64, id: i64, folder: &str, before: Option<Capture>) {
    let pair = before.and_then(|a| capture(db, project, id, folder).map(|b| (a, b)));
    if let Some((before, after)) = pair
        && before.head == after.head
        && save(db, project, id, folder, before, after).is_ok()
    {
        return;
    }
    let _ = db.execute(
        "UPDATE checkpoints SET state='unavailable' WHERE message=? AND state='capturing'",
        [id],
    );
}

fn absent(root: &Path, path: &str) -> Result<PathBuf> {
    let (parent, name) = path.rsplit_once('/').unwrap_or(("", path));
    if !files::valid(name) {
        return Err(Error::Invalid);
    }
    let file = files::resolve(root, parent)?.join(name);
    if file
        .symlink_metadata()
        .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
    {
        Ok(file)
    } else {
        Err(Error::Stale)
    }
}

fn save(
    db: &mut Connection,
    project: i64,
    id: i64,
    folder: &str,
    before: Capture,
    mut after: Capture,
) -> Result<()> {
    let root = repository(folder)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if !exclusive(&tx, project, folder)? {
        return Err(Error::Stale);
    }
    let mut partial = before.partial || after.partial;
    let mut count = 0;
    for (path, (old, executable)) in before.files {
        let result = after.files.remove(&path).map(|f| f.0);
        if result.as_ref() == Some(&old) {
            continue;
        }
        if result.is_none() && absent(&root, &path).is_err() {
            partial = true;
            continue;
        }
        count += tx.execute(
            "INSERT INTO file_changes(message,path,original,result,executable) VALUES(?,?,?,?,?)",
            params![id, path, old, result, executable],
        )?;
    }
    // Never label a skipped file as a creation.
    for (path, (text, _)) in after.files {
        if !before.listed.contains(&path) {
            count += tx.execute(
                "INSERT INTO file_changes(message,path,result,executable) VALUES(?,?,?,0)",
                params![id, path, text],
            )?;
        }
    }
    let state = match (count, partial) {
        (0, false) => "clean",
        (0, true) => "limited",
        (_, true) => "partial",
        _ => "ready",
    };
    if tx.execute(
        "UPDATE checkpoints SET state=?,head=? WHERE message=? AND state='capturing'",
        params![state, before.head, id],
    )? != 1
    {
        return Err(Error::Stale);
    }
    tx.commit()?;
    Ok(())
}

#[derive(Deserialize)]
pub struct Request {
    project: i64,
    chat: i64,
    message: i64,
    path: Option<String>,
    #[serde(default)]
    restore: bool,
}

fn review(input: Request) -> Result<Value> {
    let mut db = workspace::connection(&folders::data_dir()?)?;
    let tx = db.transaction_with_behavior(if input.restore {
        TransactionBehavior::Immediate
    } else {
        TransactionBehavior::Deferred
    })?;
    let (folder, revision): (String, String) = tx.query_row(
        "SELECT k.folder,k.head FROM checkpoints k JOIN messages m ON k.message=m.id
         JOIN chats c ON c.id=m.chat JOIN agent_replies a ON a.message=m.id
         WHERE k.message=? AND c.id=? AND c.project=? AND c.archived=0
         AND k.state IN ('ready','partial') AND a.status!='running'",
        params![input.message, input.chat, input.project],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if workspace::effective_folder(&tx, input.project, Some(input.chat))? != folder
        || !exclusive(&tx, input.project, &folder)?
    {
        return Err(Error::Stale);
    }
    let Some(path) = input.path else {
        if input.restore {
            return Err(Error::Invalid);
        }
        let mut query =
            tx.prepare("SELECT path,restored FROM file_changes WHERE message=? ORDER BY path")?;
        let rows = query.query_map([input.message], |r| {
            Ok(json!({"path":r.get::<_,String>(0)?, "restored":r.get::<_,bool>(1)?}))
        })?;
        return Ok(Value::Array(rows.collect::<rusqlite::Result<Vec<_>>>()?));
    };
    type Saved = (Option<String>, Option<String>, bool, bool);
    let (before, after, executable, restored): Saved = tx.query_row(
        "SELECT original,result,executable,restored FROM file_changes WHERE message=? AND path=?",
        params![input.message, path],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )?;
    let root = repository(&folder)?;
    let unchanged = match &after {
        Some(text) => read(&root, &path).is_ok_and(|v| v.0 == *text),
        None => absent(&root, &path).is_ok(),
    };
    let safe = !restored && unchanged && head(&root)? == revision;
    if !input.restore {
        return Ok(json!({"before":before,"after":after,"safe":safe,"restored":restored}));
    }
    workspace::ensure_idle(&tx, input.project, None)?;
    if !safe {
        return Err(Error::Stale);
    }
    let original = before.ok_or(Error::Invalid)?;
    restore(&root, &path, &original, after.as_deref(), executable)?;
    tx.execute(
        "UPDATE file_changes SET restored=1 WHERE message=? AND path=?",
        params![input.message, path],
    )?;
    tx.commit()?;
    Ok(json!(true))
}

fn restore(
    root: &Path,
    path: &str,
    original: &str,
    after: Option<&str>,
    executable: bool,
) -> Result<()> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(if executable { 0o700 } else { 0o600 });
    }
    #[cfg(not(unix))]
    let _ = executable;
    let Some(expected) = after else {
        let target = absent(root, path)?;
        let mut file = options.open(target).map_err(|_| Error::Stale)?;
        return file
            .write_all(original.as_bytes())
            .and_then(|_| file.sync_all())
            .map_err(|_| Error::Storage);
    };
    let target = files::resolve(root, path)?;
    let permissions = target.metadata().map_err(|_| Error::Folder)?.permissions();
    if permissions.readonly() {
        return Err(Error::Forbidden);
    }
    // Stage the replacement beside the target, then recheck immediately before the atomic rename.
    let temp = target.with_file_name(format!(
        ".braincode-{:016x}.tmp",
        getrandom::u64().map_err(|_| Error::Storage)?
    ));
    let mut file = options.open(&temp).map_err(|_| Error::Folder)?;
    let result = (|| {
        file.write_all(original.as_bytes())
            .and_then(|_| file.set_permissions(permissions))
            .and_then(|_| file.sync_all())
            .map_err(|_| Error::Storage)?;
        drop(file);
        if read(root, path)?.0 != expected {
            return Err(Error::Stale);
        }
        fs::rename(&temp, target).map_err(|_| Error::Folder)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result
}

pub async fn handle(Json(input): Json<Request>) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || review(input).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}
