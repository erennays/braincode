use crate::{
    files, folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeSet,
    io::{Read, Write as _},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::{Arc, Mutex, MutexGuard, mpsc},
    thread,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    project: i64,
    chat: Option<i64>,
    folder: String,
    revision: Option<String>,
    path: Option<String>,
    #[serde(default)]
    staged: bool,
    #[serde(default)]
    ignore_space: bool,
    #[serde(default)]
    branches: bool,
}

#[derive(Serialize, Default)]
pub struct Overview {
    branch: String,
    upstream: Option<String>,
    divergence: Option<String>,
    remote: Option<String>,
    github: Option<String>,
    detached: bool,
    changes: Vec<Change>,
    /// Added and removed lines in tracked files, compared with the last commit.
    #[serde(skip_serializing_if = "Option::is_none")]
    lines: Option<[u64; 2]>,
    history: Vec<Commit>,
}

#[derive(Serialize)]
struct Change {
    path: String,
    status: char,
    staged: bool,
}

#[derive(Serialize)]
struct Commit {
    id: String,
    subject: String,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum View {
    Summary(Overview),
    Patch {
        patch: String,
    },
    Branches {
        local: Vec<String>,
        /// Remote branches without a local branch of the same name.
        remote: Vec<String>,
    },
}

pub(crate) fn run(root: &Path, args: &[&str]) -> Result<String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(root)
        .env("GIT_DIR", ".git")
        .env("GIT_WORK_TREE", ".")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_ALLOW_PROTOCOL", "")
        .env("GIT_NO_LAZY_FETCH", "1")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .env("LC_ALL", "C")
        .args([
            "--no-pager",
            "-c",
            "core.fsmonitor=false",
            "-c",
            "log.showSignature=false",
        ])
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for name in [
        "GIT_INDEX_FILE",
        "GIT_COMMON_DIR",
        "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    ] {
        cmd.env_remove(name);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    capture(cmd, 4)
}

pub(super) fn capture(cmd: Command, seconds: u64) -> Result<String> {
    capture_with_input(cmd, seconds, None)
}

pub(super) fn capture_with_input(
    mut cmd: Command,
    seconds: u64,
    input: Option<Vec<u8>>,
) -> Result<String> {
    if input.is_some() {
        cmd.stdin(Stdio::piped());
    }
    let gh = cmd.get_program() == "gh";
    crate::transport::strip_claude(&mut cmd);
    let mut child = cmd.spawn().map_err(|e| {
        if gh && e.kind() == std::io::ErrorKind::NotFound {
            Error::GhMissing
        } else {
            Error::Git
        }
    })?;
    let diagnostic = child.stderr.take().map(|stderr| {
        let (send, read) = mpsc::channel();
        thread::spawn(move || {
            let mut text = String::new();
            let _ = stderr.take(8192).read_to_string(&mut text);
            let _ = send.send(text.to_ascii_lowercase());
        });
        read
    });
    if let Some(bytes) = input {
        let mut stdin = child.stdin.take().ok_or(Error::Git)?;
        thread::spawn(move || {
            let _ = stdin.write_all(&bytes);
        });
    }
    let stdout = child.stdout.take().ok_or(Error::Git)?;
    let (sender, receiver) = mpsc::channel();
    const LIMIT: usize = 1024 * 1024;
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = stdout.take(LIMIT as u64 + 1).read_to_end(&mut bytes);
        let _ = sender.send(result.map(|_| bytes));
    });
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let read = receiver.recv_timeout(deadline.saturating_duration_since(Instant::now()));
    let result = match read {
        Ok(Ok(bytes)) if bytes.len() > LIMIT => Err(Error::GitLimit),
        Ok(Ok(bytes)) => loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => {
                    return Ok(String::from_utf8_lossy(&bytes).into_owned());
                }
                Ok(Some(status)) if gh => {
                    let message = diagnostic
                        .and_then(|d| {
                            d.recv_timeout(deadline.saturating_duration_since(Instant::now()))
                                .ok()
                        })
                        .unwrap_or_default();
                    return Err(
                        if status.code() == Some(4)
                            || message.contains("auth login")
                            || message.contains("http 401")
                        {
                            Error::GhLogin
                        } else if message.contains("rate limit")
                            || message.contains("http 429")
                            || bytes.windows(12).any(|w| w == b"RATE_LIMITED")
                        {
                            Error::GhRate
                        } else if ["403", "404", "405", "409", "410", "422"]
                            .iter()
                            .any(|code| message.contains(&format!("(http {code})")))
                        {
                            Error::GhRefused
                        } else {
                            Error::Git
                        },
                    );
                }
                Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(5)),
                _ => break Err(Error::Git),
            }
        },
        _ => Err(Error::Git),
    };
    let _ = child.kill();
    let _ = child.wait();
    result
}

fn summary(status: &str) -> Result<Overview> {
    let mut view = Overview::default();
    let mut oid = "";
    for line in status.split_terminator('\0') {
        if let Some(value) = line.strip_prefix("# branch.head ") {
            view.branch = value.to_owned();
        } else if let Some(value) = line.strip_prefix("# branch.oid ") {
            oid = value;
        } else if let Some(value) = line.strip_prefix("# branch.upstream ") {
            view.upstream = Some(value.to_owned());
        } else if let Some(value) = line.strip_prefix("# branch.ab ") {
            view.divergence = Some(value.to_owned());
        } else if let Some(path) = line.strip_prefix("? ") {
            view.changes.push(Change {
                path: path.into(),
                status: '?',
                staged: false,
            });
        } else if line.starts_with("1 ") || line.starts_with("u ") {
            // Porcelain v2 has eight fixed fields, or ten for conflicts. Paths can contain spaces and newlines.
            let conflict = line.starts_with("u ");
            let path = line
                .splitn(if conflict { 11 } else { 9 }, ' ')
                .last()
                .ok_or(Error::Git)?;
            if conflict {
                view.changes.push(Change {
                    path: path.into(),
                    status: 'U',
                    staged: false,
                });
            } else {
                for (index, status) in line.chars().skip(2).take(2).enumerate() {
                    if status != '.' {
                        view.changes.push(Change {
                            path: path.into(),
                            status,
                            staged: index == 0,
                        });
                    }
                }
            }
        }
    }
    if view.branch == "(detached)" {
        view.detached = true;
        view.branch = oid.chars().take(10).collect();
    }
    Ok(view)
}

fn status(root: &Path) -> Result<String> {
    run(
        root,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "--no-renames",
            "-z",
            "--untracked-files=all",
            "--ignore-submodules=all",
        ],
    )
}

pub(super) fn repository(project: i64, chat: Option<i64>, folder: &str) -> Result<PathBuf> {
    if project == crate::standalone::GROUP {
        return Err(Error::Forbidden);
    }
    let root = files::project_root(project, chat, folder)?;
    root.join(".git")
        .symlink_metadata()
        .is_ok_and(|m| m.is_dir() || m.is_file())
        .then_some(root)
        .ok_or(Error::Folder)
}

/// Binary files report dashes instead of counts and add nothing.
fn totals(numstat: &str) -> [u64; 2] {
    let mut sum = [0; 2];
    for entry in numstat.split_terminator('\0') {
        for (total, count) in sum.iter_mut().zip(entry.split('\t')) {
            *total += count.parse::<u64>().unwrap_or(0);
        }
    }
    sum
}

/// The files whose changes an agent may read. Files that usually hold secrets are only named.
/// If one of those goes away, its text may continue in any other file, so none is read.
fn shareable(status: &str) -> Vec<&str> {
    let secret = |path: &str| {
        let name = path.rsplit('/').next().unwrap_or(path).to_ascii_lowercase();
        name.starts_with(".env") || name.ends_with(".pem") || name.ends_with(".key")
    };
    let mut fields = status.split_terminator('\0');
    let mut paths = Vec::new();
    while let (Some(kind), Some(path)) = (fields.next(), fields.next()) {
        if !secret(path) {
            paths.push(path);
        } else if kind == "D" {
            return Vec::new();
        }
    }
    paths.truncate(200);
    paths
}

/// What a commit would contain, short enough for one request.
pub(crate) fn changes(root: &Path) -> Result<String> {
    let staged = !run(root, &["diff", "--cached", "--name-only"])?
        .trim()
        .is_empty();
    let base = if staged { "--cached" } else { "HEAD" };
    let diff = |extra: &[&str]| {
        let mut args = vec!["diff", base, "--no-color", "--no-ext-diff", "--no-textconv"];
        args.extend(extra);
        run(root, &args).unwrap_or_default()
    };
    let files = diff(&["--stat=120", "--"]);
    let status = diff(&["--name-status", "--no-renames", "-z", "--"]);
    let mut wanted = vec!["-U2", "--no-renames", "--"];
    wanted.extend(shareable(&status));
    let patch = if wanted.len() > 3 {
        diff(&wanted)
    } else {
        String::new()
    };
    let new = if staged {
        String::new()
    } else {
        run(root, &["ls-files", "--others", "--exclude-standard"])?
    };
    if files.trim().is_empty() && new.trim().is_empty() {
        return Err(Error::Invalid);
    }
    let recent = run(root, &["log", "--max-count=8", "--format=%s"]).unwrap_or_default();
    let clip = |text: &str, limit| text.chars().take(limit).collect::<String>();
    Ok(format!(
        "Recent subjects:\n{}\nFiles:\n{}\nNew files:\n{}\nPatch:\n{}",
        clip(&recent, 1000),
        clip(&files, 4000),
        clip(&new, 2000),
        clip(&patch, 24_000)
    ))
}

fn inspect(input: Request) -> Result<View> {
    let root = repository(input.project, input.chat, &input.folder)?;
    if input.branches {
        let (local, remote) = branches(&root)?;
        return Ok(View::Branches { local, remote });
    }
    let revision = match input.revision {
        Some(id) if matches!(id.len(), 40 | 64) && id.bytes().all(|b| b.is_ascii_hexdigit()) => {
            Some(format!("{id}^{{commit}}"))
        }
        Some(_) => return Err(Error::Invalid),
        None => None,
    };
    let mut args = if let Some(id) = &revision {
        vec!["show", "--first-parent", "--format=", id.as_str()]
    } else {
        vec!["diff"]
    };
    args.extend([
        "--no-renames",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--ignore-submodules=all",
    ]);
    if let Some(path) = &input.path {
        if path.is_empty() || !path.split('/').all(files::valid) {
            return Err(Error::Invalid);
        }
        if input.staged && revision.is_none() {
            args.push("--cached");
        }
        if input.ignore_space {
            args.push("--ignore-all-space");
        }
        args.extend(["--", path]);
        return Ok(View::Patch {
            patch: run(&root, &args)?,
        });
    }
    if revision.is_some() {
        args.extend(["--name-status", "-z", "--"]);
        let names = run(&root, &args)?;
        let mut fields = names.split_terminator('\0');
        let mut view = Overview::default();
        while let Some(status) = fields.next() {
            view.changes.push(Change {
                path: fields.next().ok_or(Error::Git)?.into(),
                status: status.chars().next().ok_or(Error::Git)?,
                staged: false,
            });
        }
        return Ok(View::Summary(view));
    }
    let status = status(&root)?;
    let mut view = summary(&status)?;
    view.remote = remote(&root)?;
    if view.remote.as_deref() == Some("origin") {
        view.github = run(&root, &["remote", "get-url", "origin"])
            .ok()
            .and_then(|url| crate::github::github_repo(url.trim()).map(str::to_owned));
    }
    if !status
        .split_terminator('\0')
        .any(|entry| entry == "# branch.oid (initial)")
    {
        if view.changes.is_empty() {
            view.lines = Some([0, 0]);
        } else {
            args.extend(["--numstat", "-z", "HEAD", "--"]);
            view.lines = run(&root, &args).ok().map(|text| totals(&text));
        }
        let log = run(
            &root,
            &["log", "--max-count=100", "--format=%H%x00%s", "-z", "--"],
        )?;
        let mut fields = log.split_terminator('\0');
        while let Some(id) = fields.next() {
            view.history.push(Commit {
                id: id.into(),
                subject: fields.next().ok_or(Error::Git)?.into(),
            });
        }
    } else {
        args.extend(["--numstat", "-z", "--cached", "--"]);
        view.lines = run(&root, &args).ok().map(|text| totals(&text));
    }
    Ok(View::Summary(view))
}

/// The most recently used branch comes first.
fn branches(root: &Path) -> Result<(Vec<String>, Vec<String>)> {
    let refs = |space: &str| -> Result<Vec<String>> {
        Ok(run(
            root,
            &[
                "for-each-ref",
                "--sort=-committerdate",
                "--format=%(refname:lstrip=2)",
                space,
            ],
        )?
        .lines()
        .map(str::to_owned)
        .collect())
    };
    let local = refs("refs/heads/")?;
    let mut remote = refs("refs/remotes/")?;
    remote.retain(|name| {
        name.split_once('/')
            .is_some_and(|(_, short)| short != "HEAD" && !local.iter().any(|b| b == short))
    });
    Ok((local, remote))
}

/// Prefers `origin`, as a plain clone does.
fn remote(root: &Path) -> Result<Option<String>> {
    let names = run(root, &["remote"])?;
    Ok(names
        .lines()
        .find(|name| *name == "origin")
        .or(names.lines().next())
        .map(str::to_owned))
}

#[derive(Deserialize)]
pub struct Write {
    project: i64,
    chat: Option<i64>,
    folder: String,
    action: Action,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Action {
    /// Without a path, every change.
    Stage {
        path: Option<String>,
    },
    Unstage {
        path: Option<String>,
    },
    Commit {
        message: String,
        #[serde(default)]
        all: bool,
        reviewed: Option<Vec<String>>,
    },
    Push,
    /// Never merges: it only moves forward to what the remote has.
    Pull,
    Switch {
        branch: String,
        #[serde(default)]
        create: bool,
    },
}

#[derive(Serialize)]
pub struct Outcome {
    ok: bool,
    /// The end of what Git and its hooks printed.
    output: String,
}

/// Unlike `run`, this keeps the user's hooks, signing and remotes working.
fn act(root: &Path, args: &[&str]) -> Result<Outcome> {
    const KEEP: usize = 8 * 1024;
    let mut cmd = Command::new("git");
    cmd.current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .env("GIT_EDITOR", "true")
        .arg("--no-pager")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for name in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_INDEX_FILE",
        "GIT_COMMON_DIR",
        "GIT_OBJECT_DIRECTORY",
        "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    ] {
        cmd.env_remove(name);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    crate::transport::strip_claude(&mut cmd);
    let mut child = cmd.spawn().map_err(|_| Error::Git)?;
    let text = Arc::new(Mutex::new(Vec::new()));
    let (sender, finished) = mpsc::channel::<()>();
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [
        child.stdout.take().map(|p| Box::new(p) as _),
        child.stderr.take().map(|p| Box::new(p) as _),
    ];
    for mut pipe in pipes.into_iter().flatten() {
        let (text, sender) = (text.clone(), sender.clone());
        thread::spawn(move || {
            let mut chunk = [0; 4096];
            while let Ok(n @ 1..) = pipe.read(&mut chunk) {
                let Ok(mut text) = text.lock() else { break };
                text.extend_from_slice(&chunk[..n]);
                let extra = text.len().saturating_sub(KEEP);
                text.drain(..extra);
            }
            drop(sender);
        });
    }
    drop(sender);
    let deadline = Instant::now() + Duration::from_secs(120);
    let ok = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(15)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(Error::GitTimeout);
            }
        }
    };
    // A hook can leave a background process that keeps the pipes open.
    let _ = finished.recv_timeout(Duration::from_secs(1));
    let text = text.lock().map_err(|_| Error::Git)?;
    Ok(Outcome {
        ok,
        output: String::from_utf8_lossy(&text).trim().to_owned(),
    })
}

pub(crate) fn checkout_pull(
    root: &Path,
    number: u32,
    head: &str,
    separate: bool,
) -> Result<Option<String>> {
    let _reserved = (!separate).then(|| Reserved::new(root)).transpose()?;
    let clean = || -> Result<()> {
        if !separate
            && !run(
                root,
                &[
                    "status",
                    "--porcelain",
                    "--untracked-files=all",
                    "--ignore-submodules=none",
                ],
            )?
            .is_empty()
        {
            return Err(Error::DirtyWorktree);
        }
        Ok(())
    };
    clean()?;
    let reference = format!("refs/pull/{number}/head");
    if !act(
        root,
        &[
            "fetch",
            "--no-tags",
            "--no-recurse-submodules",
            "--refmap=",
            "origin",
            &reference,
        ],
    )?
    .ok
    {
        return Err(Error::Git);
    }
    if run(root, &["rev-parse", "--verify", "FETCH_HEAD^{commit}"])?.trim() != head {
        return Err(Error::ChangedBranch);
    }
    let options = crate::worktree::options(root)?;
    let prefix = format!("pr-{number}-{}", &head[..8]);
    let mut branch = prefix.clone();
    let mut index = 1;
    while options.branches.contains(&branch) {
        index += 1;
        branch = format!("{prefix}-{index}");
    }
    if separate {
        return crate::worktree::create_at(root, &options, &branch, head).map(Some);
    }
    clean()?;
    run(
        root,
        &["switch", "--no-overwrite-ignore", "-c", &branch, head],
    )?;
    Ok(None)
}

/// Whether an agent is working in this folder, from any conversation.
fn occupied(root: &Path) -> Result<bool> {
    let db = workspace::connection(&folders::data_dir()?)?;
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_replies r JOIN messages m ON m.id=r.message
         JOIN chat_folders f ON f.chat=m.chat
         WHERE r.status='running' AND r.updated >= unixepoch()-30 AND f.folder=?)",
        params![folders::printable(root)?],
        |r| r.get(0),
    )?)
}

/// Folders whose files Git is replacing.
static MOVING: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());

fn moving() -> MutexGuard<'static, BTreeSet<String>> {
    MOVING.lock().unwrap_or_else(|e| e.into_inner())
}

/// Keeps Git from replacing files in this folder while an agent is starting there.
pub(crate) fn still(folder: &str) -> Result<impl Drop + use<>> {
    let folders = moving();
    if folders.contains(folder) {
        return Err(Error::Running);
    }
    Ok(folders)
}

struct Reserved(String);

impl Reserved {
    fn new(root: &Path) -> Result<Self> {
        let folder = folders::printable(root)?;
        let mut folders = moving();
        if folders.contains(&folder) || occupied(root)? {
            return Err(Error::Running);
        }
        folders.insert(folder.clone());
        Ok(Self(folder))
    }
}

impl Drop for Reserved {
    fn drop(&mut self) {
        moving().remove(&self.0);
    }
}

fn change(input: Write) -> Result<Outcome> {
    let root = repository(input.project, input.chat, &input.folder)?;
    let _reserved = matches!(input.action, Action::Pull | Action::Switch { .. })
        .then(|| Reserved::new(&root))
        .transpose()?;
    match &input.action {
        Action::Stage { path } | Action::Unstage { path } => {
            let mut args = if matches!(input.action, Action::Stage { .. }) {
                vec!["add", "--all", "--"]
            } else {
                vec!["reset", "--quiet", "--"]
            };
            match path {
                Some(path) if path.is_empty() || !path.split('/').all(files::valid) => {
                    return Err(Error::Invalid);
                }
                Some(path) => args.push(path),
                None if args[0] == "add" => args.push("."),
                None => {}
            }
            act(&root, &args)
        }
        Action::Commit {
            message,
            all,
            reviewed,
        } => {
            if message.trim().is_empty() || message.len() > 20_000 || message.contains('\0') {
                return Err(Error::Invalid);
            }
            if *all {
                let paths = reviewed.as_ref().ok_or(Error::Invalid)?;
                let current = summary(&status(&root)?)?;
                if current.changes.iter().any(|c| c.status == 'U' || c.staged)
                    || current.changes.iter().map(|c| &c.path).ne(paths.iter())
                {
                    return Err(Error::Stale);
                }
                let staged = act(&root, &["add", "--all", "--", "."])?;
                if !staged.ok {
                    return Ok(staged);
                }
            }
            act(&root, &["commit", "-m", message])
        }
        Action::Push => {
            if summary(&status(&root)?)?.upstream.is_some() {
                return act(&root, &["push"]);
            }
            let remote = remote(&root)?.ok_or(Error::Invalid)?;
            act(&root, &["push", "--set-upstream", &remote, "HEAD"])
        }
        Action::Pull => {
            if summary(&status(&root)?)?.upstream.is_none() {
                return Err(Error::Invalid);
            }
            act(&root, &["pull", "--ff-only"])
        }
        Action::Switch { branch, create } => {
            let (local, remote) = branches(&root)?;
            if *create {
                if branch.starts_with('-') || local.contains(branch) || branch.len() > 160 {
                    return Err(Error::Invalid);
                }
                run(&root, &["check-ref-format", "--branch", branch])
                    .map_err(|_| Error::Invalid)?;
                return act(&root, &["switch", "--create", branch]);
            }
            if local.contains(branch) {
                return act(&root, &["switch", "--no-guess", branch]);
            }
            if !remote.contains(branch) {
                return Err(Error::Stale);
            }
            act(&root, &["switch", "--track", branch])
        }
    }
}

pub async fn write(Json(input): Json<Write>) -> Result<Json<Outcome>> {
    tokio::task::spawn_blocking(move || change(input).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}

pub async fn handle(Json(input): Json<Request>) -> Result<Json<View>> {
    tokio::task::spawn_blocking(move || inspect(input).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_totals_skip_binary_files() {
        assert_eq!(
            totals("4\t1\ta\tb.txt\0-\t-\tlogo.png\x002\t0\tc\0"),
            [6, 1]
        );
        assert_eq!(totals(""), [0, 0]);
    }

    #[test]
    fn secrets_stay_out_of_suggestions() {
        assert_eq!(
            shareable("M\0a.txt\0M\0app/.ENV.local\0A\0tls.Key\0"),
            ["a.txt"]
        );
        // A staged rename appears as a removed and an added file.
        assert!(shareable("D\0.env.production\0A\0config.txt\0").is_empty());
    }

    #[test]
    fn keeps_both_sides_of_a_change_and_literal_names() {
        let view = summary("# branch.oid 1234567890abcdef\0# branch.head (detached)\x001 MM N... 100644 100644 100644 a b a b\nc\0? --flag\0u UU N... 100644 100644 100644 100644 a b c two words\0").unwrap();
        assert_eq!(view.branch, "1234567890");
        assert_eq!(view.changes.len(), 4);
        assert!(view.changes[0].staged);
        assert!(!view.changes[1].staged);
        assert_eq!(view.changes[1].path, "a b\nc");
        assert_eq!(view.changes[2].path, "--flag");
        assert_eq!(view.changes[3].path, "two words");
    }
}
