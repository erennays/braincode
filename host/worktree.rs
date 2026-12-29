use crate::{
    files, folders, git,
    workspace::{Error, Result},
};
use axum::Json;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

#[derive(Deserialize)]
pub struct Request {
    project: i64,
    folder: String,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Choice {
    Existing { folder: String },
    New { base: String, branch: String },
}

#[derive(Serialize)]
pub struct Options {
    pub(crate) current: Option<String>,
    pub(crate) branches: Vec<String>,
    folders: Vec<String>,
    parent: String,
}

pub(crate) fn options(root: &Path) -> Result<Options> {
    if !root
        .join(".git")
        .symlink_metadata()
        .is_ok_and(|meta| meta.is_dir() || meta.is_file())
    {
        return Err(Error::Folder);
    }
    let parent = root.parent().ok_or(Error::Folder)?.join(format!(
        "{}-worktrees",
        root.file_name()
            .and_then(|n| n.to_str())
            .ok_or(Error::Folder)?
    ));
    let branches = git::run(
        root,
        &[
            "for-each-ref",
            "--format=%(refname:lstrip=2)",
            "refs/heads/",
        ],
    )?
    .lines()
    .map(str::to_owned)
    .collect();
    let current = git::run(root, &["symbolic-ref", "--quiet", "HEAD"])
        .ok()
        .and_then(|s| s.trim().strip_prefix("refs/heads/").map(str::to_owned));
    let folders = git::run(root, &["worktree", "list", "--porcelain", "-z"])?
        .split("\0\0")
        .filter_map(|entry| {
            let path = entry.split('\0').next()?.strip_prefix("worktree ")?;
            let path = folders::resolve(path).ok()?;
            (path != root && path.join(".git").exists()).then(|| folders::printable(&path).ok())?
        })
        .collect();
    Ok(Options {
        current,
        branches,
        folders,
        parent: folders::printable(&parent)?,
    })
}

pub async fn handle(Json(input): Json<Request>) -> Result<Json<Options>> {
    tokio::task::spawn_blocking(move || {
        options(&files::project_root(input.project, None, &input.folder)?).map(Json)
    })
    .await
    .map_err(|_| Error::Storage)?
}

fn create(root: &Path, options: Options, base: &str, branch: &str) -> Result<(String, String)> {
    if !options.branches.iter().any(|b| b == base)
        || options.branches.iter().any(|b| b == branch)
        || branch.starts_with('-')
        || branch.len() > 160
        || branch.split('/').any(|part| {
            part.is_empty()
                || part.starts_with('.')
                || part.ends_with('.')
                || !part
                    .chars()
                    .all(|c| c.is_alphanumeric() || "-_.".contains(c))
        })
    {
        return Err(Error::Worktree);
    }
    git::run(root, &["check-ref-format", &format!("refs/heads/{branch}")])?;
    let oid = base_commit(root, base)?;
    Ok((create_at(root, &options, branch, &oid)?, oid))
}

pub(crate) fn base_commit(root: &Path, base: &str) -> Result<String> {
    let oid = git::run(
        root,
        &[
            "rev-parse",
            "--verify",
            &format!("refs/heads/{base}^{{commit}}"),
        ],
    )?;
    Ok(oid.trim().to_owned())
}

pub(crate) fn create_at(root: &Path, options: &Options, branch: &str, oid: &str) -> Result<String> {
    let mut target = Path::new(&options.parent).to_owned();
    for part in branch.split('/') {
        match fs::create_dir(&target) {
            Ok(()) => (),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => (),
            _ => return Err(Error::Worktree),
        }
        if !target.symlink_metadata().is_ok_and(|m| m.is_dir()) || target.join(".git").exists() {
            return Err(Error::Worktree);
        }
        target.push(part);
    }
    if !target
        .symlink_metadata()
        .is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
    {
        return Err(Error::Worktree);
    }
    let path = folders::printable(&target)?;
    git::run(
        root,
        &["worktree", "add", "-b", branch, "--", &path, oid.trim()],
    )?;
    Ok(path)
}

fn common_dir(root: &Path) -> Result<std::path::PathBuf> {
    let common = git::run(root, &["rev-parse", "--git-common-dir"])?;
    root.join(common.trim_end())
        .canonicalize()
        .map_err(|_| Error::Worktree)
}

pub fn assign(db: &Connection, chat: i64, source: &str, choice: &Choice) -> Result<()> {
    let root = folders::resolve(source)?;
    if folders::printable(&root)? != source {
        return Err(Error::Folder);
    }
    let choices = options(&root).map_err(|_| Error::Worktree)?;
    let (folder, base, branch) = match choice {
        Choice::Existing { folder } if choices.folders.contains(folder) => {
            let path = folders::resolve(folder)?;
            crate::standalone::separate(&path)?;
            if common_dir(&path)? != common_dir(&root)? {
                return Err(Error::Worktree);
            }
            let head = git::run(&path, &["rev-parse", "--verify", "HEAD"])?;
            let branch = git::run(&path, &["symbolic-ref", "--short", "HEAD"])
                .ok()
                .map(|s| s.trim().to_owned());
            (folder.clone(), head.trim().to_owned(), branch)
        }
        Choice::New { base, branch } => {
            let (folder, oid) =
                create(&root, choices, base, branch).map_err(|_| Error::Worktree)?;
            (folder, oid, Some(branch.clone()))
        }
        _ => return Err(Error::Worktree),
    };
    db.execute(
        "INSERT INTO checkouts(chat,folder,base,branch) VALUES(?,?,?,?)",
        params![chat, folder, base, branch],
    )?;
    Ok(())
}

pub fn exclusive(db: &Connection, project: i64, chat: i64, folder: &str) -> Result<bool> {
    let own: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM checkouts WHERE chat=?1 AND folder=?2)
         AND NOT EXISTS(SELECT 1 FROM chat_folders WHERE chat<>?1 AND folder=?2)
         AND NOT EXISTS(SELECT 1 FROM projects WHERE folder=?2)",
        params![chat, folder],
        |r| r.get(0),
    )?;
    if !own {
        return Ok(false);
    }
    let root = folders::resolve(&crate::workspace::effective_folder(db, project, None)?)?;
    let path = folders::resolve(folder)?;
    Ok(
        options(&root).is_ok_and(|o| o.folders.iter().any(|f| f == folder))
            && common_dir(&root)? == common_dir(&path)?,
    )
}

pub(crate) fn remove_comparison(
    root: &Path,
    path: &Path,
    branch: &str,
    base: &str,
    disconnect: impl FnOnce(),
) -> Result<bool> {
    if git::run(path, &["symbolic-ref", "HEAD"])?.trim() != format!("refs/heads/{branch}")
        || base_commit(root, branch)? != base
    {
        return Err(Error::ChangedBranch);
    }
    // Git can discard ignored files and overlook skip-worktree or assume-unchanged entries.
    if !git::run(
        path,
        &[
            "status",
            "--porcelain",
            "--untracked-files=all",
            "--ignored",
            "--ignore-submodules=none",
        ],
    )?
    .is_empty()
        || git::run(path, &["ls-files", "-v", "-z"])?
            .split_terminator('\0')
            .any(|line| !line.starts_with("H "))
    {
        return Err(Error::DirtyWorktree);
    }
    disconnect();
    git::run(
        root,
        &["worktree", "remove", "--", &folders::printable(path)?],
    )
    .map_err(|_| Error::Worktree)?;
    // The branch can move or be unmerged in the main checkout. Leave it for manual review.
    Ok(base_commit(root, branch).is_ok_and(|oid| oid == base)
        && git::run(root, &["branch", "-d", "--", branch]).is_ok())
}
