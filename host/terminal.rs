use crate::{
    folders,
    workspace::{self, Error, Result},
};
use axum::{Json, extract::State};
use portable_pty::{Child, CommandBuilder, MasterPty, PtySize, native_pty_system};
use rusqlite::{Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, VecDeque},
    io::{Read, Write},
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
};

const MAX_LINES: usize = 5000;
const MAX_BYTES: usize = 8 * 1024 * 1024;
const PAGE: usize = 32 * 1024;

#[derive(Default)]
struct History {
    bytes: VecDeque<u8>,
    lines: usize,
    start: u64,
    eof: bool,
}

impl History {
    fn append(&mut self, chunk: &[u8]) {
        self.lines += chunk.iter().filter(|&&c| c == b'\n').count();
        self.bytes.extend(chunk);
        while self.bytes.len() > MAX_BYTES || self.lines > MAX_LINES {
            if self.bytes.pop_front() == Some(b'\n') {
                self.lines -= 1;
            }
            self.start += 1;
        }
    }

    fn page(&self, from: u64) -> Value {
        let offset = from.saturating_sub(self.start).min(self.bytes.len() as u64) as usize;
        let bytes: Vec<u8> = self.bytes.range(offset..).take(PAGE).copied().collect();
        let next = offset + bytes.len();
        json!({"bytes":bytes,"cursor":self.start+next as u64,"reset":from<self.start,
            "more":next<self.bytes.len(),"eof":self.eof && next==self.bytes.len()})
    }

    fn clear(&mut self) {
        self.start += self.bytes.len() as u64 + 1;
        self.bytes.clear();
        self.lines = 0;
    }
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum Action {
    List,
    Open {
        shell: String,
        folder: String,
    },
    /// Types a saved project command into a shell. An idle shell from its last run is used again.
    Run {
        id: i64,
        folder: String,
    },
    Read {
        id: i64,
        cursor: u64,
    },
    Write {
        id: i64,
        data: String,
    },
    Resize {
        id: i64,
        cols: u16,
        rows: u16,
    },
    Clear {
        id: i64,
    },
    Close {
        id: i64,
    },
}

#[derive(Deserialize)]
pub struct Request {
    chat: Option<i64>,
    project: i64,
    action: Action,
}

struct Session {
    /// Set once a view reports its size.
    sized: Arc<AtomicBool>,
    action: Option<(i64, String)>,
    number: u64,
    project: i64,
    folder: String,
    shell: String,
    child: Box<dyn Child + Send + Sync>,
    master: Box<dyn MasterPty + Send>,
    input: mpsc::SyncSender<String>,
    history: Arc<Mutex<History>>,
}

impl Session {
    /// True when the shell itself waits for input in its first folder. Only Linux can tell, so
    /// elsewhere it counts as busy.
    fn idle(&mut self) -> bool {
        if !matches!(self.child.try_wait(), Ok(None)) {
            return false;
        }
        #[cfg(target_os = "linux")]
        return self.child.process_id().is_some_and(|id| {
            self.master.process_group_leader() == Some(id as i32)
                && std::fs::read_link(format!("/proc/{id}/cwd"))
                    .is_ok_and(|now| now == std::path::Path::new(&self.folder))
        });
        #[cfg(not(target_os = "linux"))]
        false
    }

    fn tab(&self, id: i64) -> Value {
        json!({"id":id,"shell":self.shell,"number":self.number,"name":self.action.as_ref().map(|a| &a.1)})
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        if let Ok(None) = self.child.try_wait() {
            let _ = self.child.kill();
            let _ = self.child.wait();
        }
    }
}

#[derive(Default)]
struct Registry {
    next: u64,
    sessions: BTreeMap<i64, Session>,
}

#[derive(Default, Clone)]
pub struct Pool(Arc<Mutex<Registry>>);

#[cfg(windows)]
fn shells() -> Vec<(&'static str, PathBuf)> {
    let base = PathBuf::from(std::env::var_os("SystemRoot").unwrap_or_default()).join("System32");
    vec![
        (
            "PowerShell",
            base.join("WindowsPowerShell/v1.0/powershell.exe"),
        ),
        ("cmd", base.join("cmd.exe")),
    ]
}

#[cfg(not(windows))]
fn shells() -> Vec<(&'static str, PathBuf)> {
    vec![
        ("bash", "/bin/bash".into()),
        ("zsh", "/bin/zsh".into()),
        ("sh", "/bin/sh".into()),
    ]
}

// ConPTY requests the inherited cursor before it starts the shell. Handle this
// once on the host so replaying history never writes a reply to the shell.
fn initial_cursor(reader: &mut impl Read, history: &mut History) -> bool {
    let mut prefix = [0; 4];
    for n in 0..prefix.len() {
        if reader.read_exact(&mut prefix[n..=n]).is_err() {
            history.append(&prefix[..n]);
            return false;
        }
        if !b"\x1b[6n".starts_with(&prefix[..=n]) {
            history.append(&prefix[..=n]);
            return false;
        }
    }
    true
}

fn open(
    number: u64,
    project: i64,
    folder: String,
    shell: String,
    path: PathBuf,
) -> Result<Session> {
    let pair = native_pty_system()
        .openpty(PtySize {
            rows: 24,
            cols: 80,
            ..Default::default()
        })
        .map_err(|_| Error::Terminal)?;
    let mut command = CommandBuilder::new(path);
    command.cwd(&folder);
    command.env("TERM", "xterm-256color");
    for name in crate::transport::CLAUDE_ENV {
        command.env_remove(name);
    }
    command.env_remove("BRAINCODE_ACP");
    command.env_remove("BRAINCODE_DATA_DIR");
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|_| Error::Terminal)?;
    let mut writer = pair.master.take_writer().map_err(|_| Error::Terminal)?;
    let child = pair
        .slave
        .spawn_command(command)
        .map_err(|_| Error::Terminal)?;
    let history = Arc::new(Mutex::new(History::default()));
    let output = history.clone();
    let (ready, startup) = mpsc::sync_channel(1);
    thread::spawn(move || {
        if cfg!(windows) {
            let mut first = History::default();
            let inherited = initial_cursor(&mut reader, &mut first);
            if let Ok(mut log) = output.lock() {
                log.append(first.bytes.make_contiguous());
            }
            let _ = ready.send(inherited);
        }
        let mut chunk = [0; 8192];
        while let Ok(n) = reader.read(&mut chunk) {
            if n == 0 {
                break;
            }
            let Ok(mut history) = output.lock() else {
                return;
            };
            history.append(&chunk[..n]);
        }
        if let Ok(mut history) = output.lock() {
            history.eof = true;
        }
    });
    let (input, rx) = mpsc::sync_channel::<String>(32);
    thread::spawn(move || {
        if cfg!(windows)
            && startup.recv_timeout(std::time::Duration::from_secs(3)) == Ok(true)
            && writer
                .write_all(b"\x1b[1;1R")
                .and_then(|_| writer.flush())
                .is_err()
        {
            return;
        }
        for text in rx {
            if writer
                .write_all(text.as_bytes())
                .and_then(|_| writer.flush())
                .is_err()
            {
                break;
            }
        }
    });
    Ok(Session {
        action: None,
        sized: Arc::default(),
        number,
        project,
        folder,
        shell,
        child,
        master: pair.master,
        input,
        history,
    })
}

fn add(
    db: &Connection,
    registry: &mut Registry,
    project: i64,
    folder: String,
    shell: &str,
) -> Result<Value> {
    if folders::printable(&folders::resolve(&folder)?)? != folder {
        return Err(Error::Folder);
    }
    if registry.sessions.len() >= 16 {
        return Err(Error::Terminal);
    }
    let (_, path) = shells()
        .into_iter()
        .find(|(name, p)| *name == shell && p.is_absolute() && p.is_file())
        .ok_or(Error::Invalid)?;
    registry.next += 1;
    let session = open(registry.next, project, folder, shell.into(), path)?;
    // A stale viewer must not type into a replacement shell after a host restart.
    let id: i64 = db.query_row("SELECT (random() & 4503599627370495) + 1", [], |r| r.get(0))?;
    if registry.sessions.contains_key(&id) {
        return Err(Error::Terminal);
    }
    let tab = session.tab(id);
    registry.sessions.insert(id, session);
    Ok(tab)
}

fn run(pool: Pool, req: Request) -> Result<Value> {
    let db = workspace::connection(&folders::data_dir()?)?;
    let mut registry = pool.0.lock().map_err(|_| Error::Terminal)?;
    let folder = workspace::effective_folder(&db, req.project, req.chat)?;
    let id = match &req.action {
        Action::List => {
            let available: Vec<_> = shells()
                .into_iter()
                .filter(|(_, p)| p.is_absolute() && p.is_file())
                .map(|(name, _)| name)
                .collect();
            let mut sessions: Vec<_> = registry
                .sessions
                .iter()
                .filter(|(_, s)| s.project == req.project && s.folder == folder)
                .collect();
            sessions.sort_by_key(|(_, s)| s.number);
            let tabs: Vec<_> = sessions.into_iter().map(|(id, s)| s.tab(*id)).collect();
            return Ok(json!({"shells":available,"tabs":tabs}));
        }
        Action::Open {
            shell,
            folder: expected,
        } => {
            if expected != &folder {
                return Err(Error::Folder);
            }
            return add(&db, &mut registry, req.project, folder, shell);
        }
        Action::Run {
            id: action,
            folder: expected,
        } => {
            if expected != &folder {
                return Err(Error::Folder);
            }
            let (name, command): (String, String) = db
                .query_row(
                    "SELECT name,command FROM actions WHERE id=? AND project=?",
                    [action, &req.project],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?
                .ok_or(Error::Stale)?;
            let idle = registry.sessions.iter_mut().find_map(|(id, s)| {
                (s.project == req.project
                    && s.folder == folder
                    && s.action.as_ref().is_some_and(|a| a.0 == *action)
                    && s.idle())
                .then_some(*id)
            });
            let reused = idle;
            let idle = reused.is_some();
            let id = match reused {
                Some(id) => id,
                None => {
                    let (shell, _) = shells()
                        .into_iter()
                        .find(|(_, p)| p.is_absolute() && p.is_file())
                        .ok_or(Error::Terminal)?;
                    add(&db, &mut registry, req.project, folder, shell)?["id"]
                        .as_i64()
                        .ok_or(Error::Terminal)?
                }
            };
            let session = registry.sessions.get_mut(&id).ok_or(Error::Terminal)?;
            session.action = Some((*action, name));
            let input = session.input.clone();
            let history = session.history.clone();
            let sized = session.sized.clone();
            thread::spawn(move || {
                // A new shell first needs its prompt and the size of the view. Otherwise it
                // redraws the prompt at the new width over the output of the command.
                for _ in 0..40 {
                    if sized.load(Ordering::Relaxed)
                        && history.lock().is_ok_and(|log| !log.bytes.is_empty())
                    {
                        break;
                    }
                    thread::sleep(std::time::Duration::from_millis(50));
                }
                // Text that was typed but not sent must not become part of the command.
                if idle {
                    let _ = input.try_send("\u{3}".into());
                }
                thread::sleep(std::time::Duration::from_millis(150));
                let _ = input.try_send(command + "\r");
            });
            return Ok(session.tab(id));
        }
        Action::Read { id, .. }
        | Action::Resize { id, .. }
        | Action::Write { id, .. }
        | Action::Clear { id }
        | Action::Close { id } => *id,
    };
    let session = registry
        .sessions
        .get_mut(&id)
        .filter(|s| s.project == req.project && s.folder == folder)
        .ok_or(Error::Stale)?;
    match req.action {
        Action::Read { cursor, .. } => {
            let exited = session
                .child
                .try_wait()
                .map_err(|_| Error::Terminal)?
                .is_some();
            let history = session.history.clone();
            drop(registry);
            let mut history = history.lock().map_err(|_| Error::Terminal)?;
            if exited {
                history.eof = true;
            }
            return Ok(history.page(cursor));
        }
        Action::Write { data, .. } => {
            if data.len() > 65536 {
                return Err(Error::Invalid);
            }
            session.input.try_send(data).map_err(|_| Error::Terminal)?;
        }
        Action::Resize { cols, rows, .. } => {
            if !(2..=512).contains(&cols) || !(1..=256).contains(&rows) {
                return Err(Error::Invalid);
            }
            session.sized.store(true, Ordering::Relaxed);
            session
                .master
                .resize(PtySize {
                    cols,
                    rows,
                    ..Default::default()
                })
                .map_err(|_| Error::Terminal)?;
        }
        Action::Clear { .. } => session.history.lock().map_err(|_| Error::Terminal)?.clear(),
        Action::Close { .. } => {
            let session = registry.sessions.remove(&id);
            drop(registry);
            drop(session);
        }
        _ => unreachable!(),
    }
    Ok(Value::Null)
}

impl Pool {
    #[cfg(target_os = "linux")]
    pub fn processes(&self, project: i64) -> Result<Vec<(u32, &'static str)>> {
        let mut registry = self.0.lock().map_err(|_| Error::Terminal)?;
        Ok(registry
            .sessions
            .values_mut()
            .filter_map(|s| {
                if s.project != project || !matches!(s.child.try_wait(), Ok(None)) {
                    return None;
                }
                Some((s.child.process_id()?, "terminal"))
            })
            .collect())
    }

    pub fn while_closed<T>(
        &self,
        project: i64,
        folder: Option<&str>,
        change: impl FnOnce() -> Result<T>,
    ) -> Result<T> {
        let registry = self.0.lock().map_err(|_| Error::Terminal)?;
        if registry
            .sessions
            .values()
            .any(|s| s.project == project && folder.is_none_or(|path| s.folder == path))
        {
            return Err(Error::TerminalOpen);
        }
        change()
    }
}

pub async fn handle(State(pool): State<Pool>, Json(request): Json<Request>) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || run(pool, request).map(Json))
        .await
        .map_err(|_| Error::Terminal)?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn consumes_only_the_initial_cursor_query() {
        let mut history = History::default();
        let mut input = &b"\x1b[6nprompt"[..];
        assert!(initial_cursor(&mut input, &mut history));
        assert_eq!(input, b"prompt");
        assert!(history.bytes.is_empty());
        let mut other = &b"\x1b[0m"[..];
        assert!(!initial_cursor(&mut other, &mut history));
        history.append(other);
        assert_eq!(history.bytes.make_contiguous(), b"\x1b[0m");
    }
    #[test]
    fn scrollback_discards_old_lines_and_resets_stale_cursors() {
        let mut log = History::default();
        log.append(b"old\n");
        log.append(&vec![b'\n'; MAX_LINES]);
        assert_eq!(log.start, 4);
        assert_eq!(log.page(0)["reset"], true);
        assert_eq!(log.bytes.len(), MAX_LINES);
        let cursor = log.page(4)["cursor"].as_u64().unwrap();
        log.clear();
        log.append("ışık".as_bytes());
        assert_eq!(log.page(cursor)["reset"], true);
        assert_eq!(log.page(cursor)["bytes"], json!("ışık".as_bytes()));
    }
}
