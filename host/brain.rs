use crate::{
    files, folders, git, guard,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    path::Path,
    process::{Command, Stdio},
};

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Action {
    Status,
    Destination {
        folder: Option<String>,
        ids: Vec<i64>,
    },
    Connect {
        folder: String,
    },
    Disconnect,
    Check,
    Install {
        folder: String,
        package: String,
    },
    Update {
        version: String,
    },
    Restore {
        id: i64,
        owner: Option<i64>,
        reply: Option<i64>,
    },
    Project {
        slug: String,
    },
    Committed {
        path: String,
    },
    Search {
        query: String,
    },
    Read {
        path: String,
    },
    Save {
        path: String,
        expected: Option<String>,
        original: Option<String>,
        content: String,
    },
}
#[derive(Deserialize)]
pub struct Request {
    vault: Option<String>,
    project: Option<i64>,
    chat: Option<i64>,
    #[serde(flatten)]
    action: Action,
}

fn configured(db: &Connection) -> Result<Option<String>> {
    Ok(db.query_row("SELECT brain FROM settings", [], |r| r.get(0))?)
}

pub fn outside(db: &Connection, folder: &Path) -> Result<()> {
    if let Some(path) = configured(db)? {
        let within = folders::printable(folder)?;
        if Path::new(&within).starts_with(&path)
            || folders::resolve(&path).is_ok_and(|root| folder.starts_with(root))
        {
            return Err(Error::Forbidden);
        }
    }
    Ok(())
}

fn eligible(path: &str) -> bool {
    path.len() <= 1024
        && path.to_lowercase().ends_with(".md")
        && path.split('/').all(|name| {
            files::valid(name)
                && !name.starts_with(['.', '-'])
                && !name.ends_with([' ', '.'])
                && !matches!(
                    name.to_ascii_lowercase().as_str(),
                    "agents.md" | "claude.md" | "gemini.md" | "receipts" | "node_modules"
                )
        })
}

fn run(root: &Path, args: &[&str], input: Option<Value>) -> Result<String> {
    python(root, "beyin.py", args, input)
}

fn python(root: &Path, script: &str, args: &[&str], input: Option<Value>) -> Result<String> {
    let launcher = files::resolve(root, script)?;
    if !launcher.is_file() {
        return Err(Error::Folder);
    }
    let mut cmd = if cfg!(windows) {
        let mut c = Command::new("py");
        c.arg("-3");
        c
    } else {
        Command::new("python3")
    };
    cmd.current_dir(root)
        .arg("-X")
        .arg("utf8")
        .arg(launcher)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let limit = if script != "beyin.py" || args == ["update"] {
        180
    } else {
        20
    };
    git::capture_with_input(cmd, limit, input.map(|v| v.to_string().into_bytes()))
        .map_err(|_| Error::Storage)
}

fn process(req: Request) -> Result<Value> {
    let db = workspace::connection(&folders::data_dir()?)?;
    let vault = configured(&db)?;
    let _lock = if matches!(
        req.action,
        Action::Restore { .. }
            | Action::Destination { .. }
            | Action::Connect { .. }
            | Action::Disconnect
            | Action::Install { .. }
            | Action::Update { .. }
    ) {
        Some(crate::maintenance::exclusive()?)
    } else {
        None
    };
    if matches!(req.action, Action::Status) {
        let moved = match &vault {
            Some(path) => guard::moved(&db, path)?,
            None => Vec::new(),
        };
        if let (Some(path), Some(project), Some(chat)) = (&vault, req.project, req.chat)
            && let Ok(cwd) = workspace::effective_folder(&db, project, Some(chat))
            && let (Ok(folder), Ok(root)) = (folders::resolve(&cwd), folders::resolve(path))
            && folder.starts_with(root)
        {
            return Ok(
                json!({"vault":vault,"moved":moved,"destination":guard::linked(&db,path,project)?}),
            );
        }
        return Ok(json!({"vault":vault,"moved":moved}));
    }
    if req.vault != vault {
        return Err(Error::Stale);
    }
    if matches!(req.action, Action::Disconnect) {
        if db.execute("UPDATE settings SET brain=NULL WHERE brain IS ?", [vault])? != 1 {
            return Err(Error::Stale);
        }
        return Ok(json!({"vault":null}));
    }
    if matches!(req.action, Action::Update { .. } | Action::Install { .. })
        && db.query_row(
            "SELECT EXISTS(SELECT 1 FROM agent_replies
             WHERE status='running' AND updated >= unixepoch()-30)",
            [],
            |r| r.get::<_, bool>(0),
        )?
    {
        return Err(Error::Running);
    }
    if let Action::Connect { ref folder } | Action::Install { ref folder, .. } = req.action {
        if vault.is_some() {
            return Err(Error::Stale);
        }
        let root = folders::resolve(folder)?;
        let data = std::fs::canonicalize(folders::data_dir()?).map_err(|_| Error::Folder)?;
        if root.parent().is_none() || root.starts_with(&data) || data.starts_with(&root) {
            return Err(Error::Folder);
        }
        let path = folders::printable(&root)?;
        if let Action::Install { package, .. } = &req.action {
            let source = folders::resolve(package)?;
            if std::fs::read_dir(&root)
                .map_err(|_| Error::Folder)?
                .next()
                .is_some()
            {
                return Err(Error::Folder);
            }
            python(&source, "scripts/install_v3.py", &["--vault", &path], None)?;
        }
        let version = run(&root, &["--version"], None)?;
        let version = version
            .trim()
            .strip_prefix("Beyin ")
            .ok_or(Error::Invalid)?;
        if db.execute("UPDATE settings SET brain=? WHERE brain IS NULL", [&path])? != 1 {
            return Err(Error::Stale);
        }
        return Ok(json!({"vault":path,"version":version,"moved":guard::moved(&db, &path)?}));
    }
    let path = vault.ok_or(Error::Forbidden)?;
    let root = folders::resolve(&path)?;
    if folders::printable(&root)? != path {
        return Err(Error::Stale);
    }
    if let Action::Destination { folder, ids } = req.action {
        let data = std::fs::canonicalize(folders::data_dir()?).map_err(|_| Error::Folder)?;
        let project = req.project.ok_or(Error::Invalid)?;
        guard::forward(
            &db,
            &data,
            &path,
            project,
            req.chat.ok_or(Error::Invalid)?,
            folder.as_deref(),
            &ids,
        )?;
        return Ok(
            json!({"destination":guard::linked(&db,&path,project)?,"moved":guard::moved(&db,&path)?}),
        );
    }
    if let Action::Restore { id, owner, reply } = req.action {
        let data = std::fs::canonicalize(folders::data_dir()?).map_err(|_| Error::Folder)?;
        guard::restore(&db, &data, &path, id, owner, reply)?;
        return Ok(json!({"moved":guard::moved(&db, &path)?}));
    }
    let call = |args: &[&str], input| -> Result<Value> {
        serde_json::from_str(&run(&root, args, input)?).map_err(|_| Error::Storage)
    };
    match req.action {
        Action::Project { slug }
            if !slug.is_empty()
                && slug.len() <= 240
                && slug.chars().all(|c| c.is_alphanumeric() || c == '-') =>
        {
            let dirs = ["300-Projects", "Projects", "Projeler"];
            let dir = dirs
                .iter()
                .find(|dir| files::resolve(&root, &format!("{dir}/{slug}.md")).is_ok())
                .copied()
                .unwrap_or_else(|| {
                    if root.join("300-Projects").is_dir() {
                        "300-Projects"
                    } else {
                        "Projects"
                    }
                });
            let source = format!("{dir}/{slug}.md");
            if !eligible(&source) {
                return Err(Error::Invalid);
            }
            Ok(json!({"path":source}))
        }
        Action::Committed { path } if eligible(&path) => {
            let text = git::run(&root, &["show", &format!("HEAD:{path}")])?;
            if text.contains(['\0', '\u{fffd}']) || text.len() > 256 * 1024 {
                return Err(Error::Invalid);
            }
            Ok(json!({"content":text}))
        }
        Action::Update { version } => {
            let check = call(&["update", "--check"], None)?;
            if check["status"] != "available" || check["version"] != version {
                return Err(Error::Stale);
            }
            run(&root, &["update"], None)?;
            let actual = run(&root, &["--version"], None)?;
            if actual.trim() != format!("Beyin {version}") {
                return Err(Error::Storage);
            }
            Ok(json!({"current":version,"latest":version}))
        }
        Action::Check => {
            let data = call(&["update", "--check"], None)?;
            if !data["current_version"].is_string() || !data["version"].is_string() {
                return Err(Error::Storage);
            }
            Ok(
                json!({"current":data["current_version"],"latest":data["version"],"available":data["status"]=="available"}),
            )
        }
        Action::Search { query } if !query.trim().is_empty() && query.len() <= 1000 => {
            let data = call(
                &[
                    "context",
                    "--compact-json",
                    "--limit",
                    "12",
                    "--budget-chars",
                    "24000",
                    "--",
                    &query,
                ],
                None,
            )?;
            let rows = data["records"]
                .as_array()
                .ok_or(Error::Storage)?
                .iter()
                .filter_map(|r| {
                    let source = r["source"].as_str()?;
                    eligible(source).then(
                        || json!({"path":source,"text":r["text"].as_str().unwrap_or_default()}),
                    )
                })
                .collect::<Vec<_>>();
            Ok(json!({"rows":rows}))
        }
        Action::Read { path } if eligible(&path) => {
            let note = call(&["note-read", &path], None)?;
            if !note["exists"].is_boolean()
                || (note["exists"] == true
                    && (!note["content"].is_string() || !note["sha256"].is_string()))
            {
                return Err(Error::Storage);
            }
            Ok(json!({"content":note["content"],"sha":note["sha256"]}))
        }
        Action::Save {
            path,
            expected,
            original,
            content,
        } if eligible(&path) && content.len() <= 256 * 1024 => {
            let payload = match (expected, original) {
                (Some(sha), Some(old)) => {
                    json!({"source":path,"expected_sha256":sha,"edits":[{"old":old,"new":content}]})
                }
                (None, None) => json!({"source":path,"expected_sha256":null,"content":content}),
                _ => return Err(Error::Invalid),
            };
            let data = call(&["note-edit", "--file", "-"], Some(payload))?;
            let sha = data["sha256"].as_str().ok_or(Error::Storage)?;
            Ok(json!({"sha":sha}))
        }
        _ => Err(Error::Invalid),
    }
}
pub async fn handle(Json(input): Json<Request>) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || process(input).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_user_markdown() {
        assert!(eligible("300-Projects/çalışma.md"));
        for p in [
            "../x.md",
            "a\\b.md",
            "a/.git/test.md",
            "a/Agents.md",
            "receipts/x.md",
            "x.py",
            "/x.md",
            "--help.md",
        ] {
            assert!(!eligible(p));
        }
    }
}
