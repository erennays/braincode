use crate::{
    files,
    workspace::{Error, Result},
};
use axum::Json;
use serde::{Deserialize, Serialize};
use std::{
    io::Read,
    path::Path,
    process::{Command, Stdio},
    sync::mpsc,
    thread,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    project: i64,
    folder: String,
    revision: Option<String>,
    path: Option<String>,
    #[serde(default)]
    staged: bool,
    #[serde(default)]
    ignore_space: bool,
}

#[derive(Serialize, Default)]
pub struct Overview {
    branch: String,
    upstream: Option<String>,
    divergence: Option<String>,
    changes: Vec<Change>,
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
    Patch { patch: String },
}

fn run(root: &Path, args: &[&str]) -> Result<String> {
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
    let mut child = cmd.spawn().map_err(|_| Error::Git)?;
    let stdout = child.stdout.take().ok_or(Error::Git)?;
    let (sender, receiver) = mpsc::channel();
    const LIMIT: usize = 1024 * 1024;
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = stdout.take(LIMIT as u64 + 1).read_to_end(&mut bytes);
        let _ = sender.send(result.map(|_| bytes));
    });
    let deadline = Instant::now() + Duration::from_secs(4);
    let read = receiver.recv_timeout(deadline.saturating_duration_since(Instant::now()));
    let result = match read {
        Ok(Ok(bytes)) if bytes.len() > LIMIT => Err(Error::GitLimit),
        Ok(Ok(bytes)) => loop {
            match child.try_wait() {
                Ok(Some(status)) if status.success() => {
                    return Ok(String::from_utf8_lossy(&bytes).into_owned());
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
        view.branch = oid.chars().take(10).collect();
    }
    Ok(view)
}

fn inspect(input: Request) -> Result<View> {
    let root = files::project_root(input.project, &input.folder)?;
    if !root
        .join(".git")
        .symlink_metadata()
        .is_ok_and(|m| m.is_dir() || m.is_file())
    {
        return Err(Error::Folder);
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
    let status = run(
        &root,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "--no-renames",
            "-z",
            "--untracked-files=all",
            "--ignore-submodules=all",
        ],
    )?;
    let mut view = summary(&status)?;
    if !status
        .split_terminator('\0')
        .any(|entry| entry == "# branch.oid (initial)")
    {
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
    }
    Ok(View::Summary(view))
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
