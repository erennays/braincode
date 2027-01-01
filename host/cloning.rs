use crate::{
    brain, folders, git, github, relocate,
    workspace::{self, Error, Result},
};
use axum::Json;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    fs,
    io::{self, Read},
    path::Path,
    process::{Command, Stdio},
    sync::Mutex,
    thread,
    time::Duration,
};

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Request {
    Options,
    Start {
        address: String,
        folder: String,
        name: String,
    },
    Status,
    Cancel {
        id: String,
    },
}

#[derive(Default)]
struct Job {
    id: String,
    cancel: bool,
    percent: Option<u8>,
    result: Option<Value>,
}
static JOB: Mutex<Job> = Mutex::new(Job {
    id: String::new(),
    cancel: false,
    percent: None,
    result: None,
});

fn source(address: &str) -> Option<String> {
    let segment = |s: &str| {
        !matches!(s, "" | "." | "..")
            && s.bytes()
                .all(|c| c.is_ascii_alphanumeric() || b"-._".contains(&c))
    };
    if address.len() > 2048 || address.starts_with('-') {
        return None;
    }
    let (host, path) = if let Some(rest) = address.strip_prefix("git@") {
        rest.split_once(':')?
    } else if let Some(rest) = address.strip_prefix("https://").or_else(|| {
        address
            .strip_prefix("ssh://")
            .map(|s| s.strip_prefix("git@").unwrap_or(s))
    }) {
        let (authority, path) = rest.split_once('/')?;
        let host = if let Some((host, port)) = authority.split_once(':') {
            port.parse::<u16>().ok()?;
            host
        } else {
            authority
        };
        (host, path)
    } else {
        let (owner, name) = address.split_once('/')?;
        return (segment(owner)
            && segment(name)
            && owner.len() <= 39
            && name.len() <= 100
            && owner
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-')
            && !owner.ends_with('-')
            && !owner.contains("--"))
        .then(|| format!("https://github.com/{address}"));
    };
    (host.split('.').all(|s| segment(s) && !s.starts_with('-'))
        && path.trim_end_matches('/').split('/').all(segment))
    .then(|| address.to_owned())
}

fn options() -> Result<Value> {
    let data = folders::data_dir()?;
    let db = workspace::connection(&data)?;
    let root: Option<String> =
        db.query_row("SELECT project_root FROM settings", [], |r| r.get(0))?;
    let root = root.unwrap_or(folders::printable(&data.join("projects"))?);
    let mut gh = github::cli();
    gh.args([
        "repo",
        "list",
        "--limit",
        "1000",
        "--json",
        "nameWithOwner",
        "--jq",
        ".[].nameWithOwner",
    ]);
    let repos = git::capture(gh, 8).ok().map(|text| {
        text.lines()
            .filter(|s| source(s).is_some())
            .map(str::to_owned)
            .collect::<Vec<_>>()
    });
    Ok(json!({"root":root,"repos":repos}))
}

/// Counting is quick. Receiving the objects is the part worth showing.
fn progress(text: &str) -> Option<u8> {
    let (_, rest) = text.rsplit_once("Receiving objects:")?;
    rest.split_once('%')?.0.trim().parse().ok()
}

fn problem(message: &str) -> &'static str {
    let s = message.to_ascii_lowercase();
    if s.contains("no space left") || s.contains("disk full") {
        "disk"
    } else if s.contains("not found") || s.contains("does not exist") {
        "missing"
    } else if [
        "permission denied",
        "authentication",
        "could not read username",
        "403",
        "401",
    ]
    .iter()
    .any(|v| s.contains(v))
    {
        "auth"
    } else if [
        "resolve host",
        "resolve hostname",
        "network",
        "timed out",
        "failed to connect",
        "connection refused",
    ]
    .iter()
    .any(|v| s.contains(v))
    {
        "network"
    } else {
        "git"
    }
}

fn download(source: &str, temp: &Path) -> std::result::Result<(), &'static str> {
    let mut cmd = Command::new("git");
    // Lets the listed private repositories download without a separate Git sign-in.
    if source.starts_with("https://github.com/")
        && git::capture(
            {
                let mut gh = github::cli();
                gh.arg("--version");
                gh
            },
            4,
        )
        .is_ok()
    {
        cmd.env("GIT_CONFIG_COUNT", "1")
            .env("GIT_CONFIG_KEY_0", "credential.https://github.com.helper")
            .env("GIT_CONFIG_VALUE_0", "!gh auth git-credential");
    }
    cmd.env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
        .env("GIT_ALLOW_PROTOCOL", "https:ssh")
        .env("GCM_INTERACTIVE", "never")
        .env("GIT_ASKPASS", "")
        .env("SSH_ASKPASS", "")
        .env("LC_ALL", "C")
        .args([
            "-c",
            "core.askPass=",
            "clone",
            "--no-recurse-submodules",
            "--progress",
            "--",
            source,
        ])
        .arg(temp)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x08000004);
    crate::transport::strip_claude(&mut cmd);
    let mut child = cmd.spawn().map_err(|_| "git")?;
    #[cfg(windows)]
    let Some(job) = crate::transport::windows::Job::attach(&child) else {
        let _ = child.kill();
        let _ = child.wait();
        return Err("git");
    };
    let mut stderr = child.stderr.take().unwrap();
    let reader = thread::spawn(move || {
        let mut tail = Vec::new();
        let mut chunk = [0; 4096];
        while let Ok(n) = stderr.read(&mut chunk) {
            if n == 0 {
                break;
            }
            if tail.len() > 8192 {
                tail.drain(..4096);
            }
            tail.extend_from_slice(&chunk[..n]);
            if let Some(percent) = progress(&String::from_utf8_lossy(&tail)) {
                JOB.lock().unwrap().percent = Some(percent);
            }
        }
        problem(&String::from_utf8_lossy(&tail))
    });
    loop {
        if JOB.lock().unwrap().cancel {
            #[cfg(unix)]
            {
                unsafe extern "C" {
                    fn kill(pid: i32, signal: i32) -> i32;
                }
                // Only the private group created above belongs to this download.
                unsafe {
                    kill(-(child.id() as i32), 9);
                }
            }
            #[cfg(windows)]
            job.terminate();
            let _ = child.kill();
            let _ = child.wait();
            return Err("cancelled");
        }
        match child.try_wait() {
            Ok(None) => thread::sleep(Duration::from_millis(100)),
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => return Err(reader.join().unwrap_or("git")),
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("git");
            }
        }
    }
}

fn publish(temp: &Path, dest: &Path, name: &str) -> Result<i64> {
    let mut db = workspace::connection(&folders::data_dir()?)?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    brain::outside(&tx, dest)?;
    let path = folders::printable(dest)?;
    if tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM projects WHERE folder=?)",
        [&path],
        |r| r.get::<_, bool>(0),
    )? {
        return Err(Error::Duplicate);
    }
    tx.execute(
        "INSERT INTO projects(name,folder,shared) VALUES(?,?,0)",
        (name, path),
    )?;
    let project = tx.last_insert_rowid();
    tx.execute("UPDATE settings SET revision=revision+1", [])?;
    relocate::exclusive(temp, dest).map_err(|e| {
        if e.kind() == io::ErrorKind::AlreadyExists {
            Error::Duplicate
        } else {
            Error::Folder
        }
    })?;
    tx.commit()?;
    Ok(project)
}

fn process(request: Request) -> Result<Value> {
    match request {
        Request::Options => options(),
        Request::Start {
            address,
            folder,
            name,
        } => {
            let source = source(&address).ok_or(Error::Invalid)?;
            if workspace::title(&name)? != name
                || name.ends_with('.')
                || name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
            {
                return Err(Error::Invalid);
            }
            let mut job = JOB.lock().unwrap();
            if !job.id.is_empty() && job.result.is_none() {
                return Err(Error::Running);
            }
            let data = folders::data_dir()?;
            let db = workspace::connection(&data)?;
            if Path::new(&folder) == data.join("projects") {
                fs::create_dir_all(&folder).map_err(|_| Error::Folder)?;
            }
            let parent = folders::resolve(&folder)?;
            brain::outside(&db, &parent)?;
            let dest = parent.join(&name);
            crate::standalone::separate(&dest)?;
            if dest.symlink_metadata().is_ok() {
                return Err(Error::Duplicate);
            }
            let id = format!("{:016x}", getrandom::u64().map_err(|_| Error::Storage)?);
            let temp = parent.join(format!(".braincode-{id}"));
            fs::create_dir(&temp).map_err(|_| Error::Folder)?;
            let identity = relocate::identity(&temp).map_err(|_| Error::Folder)?;
            *job = Job {
                id: id.clone(),
                ..Job::default()
            };
            thread::spawn(move || {
                let result = download(&source, &temp);
                let mut job = JOB.lock().unwrap();
                if relocate::identity(&temp).ok() != Some(identity) {
                    job.result = Some(json!({"error":"folder"}));
                    return;
                }
                let outcome = if job.cancel {
                    json!({"error":"cancelled"})
                } else {
                    match result {
                        Err(error) => json!({"error":error}),
                        Ok(()) => match publish(&temp, &dest, &name) {
                            Ok(project) => json!({"project":project}),
                            Err(error) => json!({"error":error}),
                        },
                    }
                };
                if outcome.get("error").is_some() {
                    let _ = fs::remove_dir_all(temp);
                }
                job.result = Some(outcome);
            });
            Ok(json!({"id":id}))
        }
        Request::Status | Request::Cancel { .. } => {
            let mut job = JOB.lock().unwrap();
            if let Request::Cancel { id } = request {
                if job.id != id {
                    return Err(Error::Stale);
                }
                job.cancel = true;
            }
            Ok(json!({"id":job.id,"result":job.result,"percent":job.percent}))
        }
    }
}
pub async fn handle(Json(request): Json<Request>) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || process(request).map(Json))
        .await
        .map_err(|_| Error::Git)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn github_shorthand_has_exactly_two_safe_segments() {
        assert_eq!(
            source("team-1/app.js").as_deref(),
            Some("https://github.com/team-1/app.js")
        );
        for address in [
            "user/..",
            "a/b/c",
            "name-/repo",
            "user/repo?q",
            "u ser/r",
            "a_b/repo",
            "user/",
        ] {
            assert!(source(address).is_none());
        }
    }

    #[test]
    fn reads_the_latest_progress() {
        let text = "Receiving objects:   7% (1/14)\rReceiving objects:  42% (6/14), 1 MiB\r";
        assert_eq!(progress(text), Some(42));
        assert_eq!(progress("Counting objects: 5%"), None);
        assert_eq!(progress("Receiving objects:  4"), None);
    }
}
