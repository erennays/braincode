//! Owner-only, opt-in import of usage counters from local CLI logs.
use crate::{
    folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    env,
    fs::{self, File},
    io::{BufRead, BufReader, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};

#[derive(Serialize, Deserialize, Default, Clone, Copy)]
pub struct Grants {
    codex: bool,
    claude: bool,
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Request {
    Status,
    Start,
    Stop,
    Save { grants: Grants },
    Delete,
}

#[derive(Serialize, Default, Clone)]
pub struct Status {
    grants: Option<Grants>,
    running: bool,
    files: usize,
    total: usize,
    bytes: u64,
    skipped: usize,
}

static STATUS: Mutex<Option<Status>> = Mutex::new(None);
static GENERATION: AtomicU64 = AtomicU64::new(0);
fn current(id: u64) -> bool {
    GENERATION.load(Ordering::Acquire) == id
}

fn permissions(db: &Connection) -> Result<Option<Grants>> {
    Ok(db
        .query_row("SELECT codex,claude FROM history_permission", [], |r| {
            Ok(Grants {
                codex: r.get(0)?,
                claude: r.get(1)?,
            })
        })
        .optional()?)
}
pub async fn handle(Json(request): Json<Request>) -> Result<Json<Status>> {
    tokio::task::spawn_blocking(move || {
        let dir = folders::data_dir()?;
        let mut db = workspace::connection(&dir)?;
        let mut guard = STATUS.lock().map_err(|_| Error::Storage)?;
        let state = guard.get_or_insert_with(Status::default);
        if matches!(
            request,
            Request::Stop | Request::Delete | Request::Save { .. }
        ) {
            GENERATION.fetch_add(1, Ordering::AcqRel);
            *state = Status::default();
            let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            match request {
                Request::Delete => {
                    {
                        // Counting stops too. Otherwise the next visit would import everything again.
                        tx.execute_batch(
                            "DELETE FROM history_usage;DELETE FROM history_cursor;
                         UPDATE history_permission SET codex=0,claude=0;",
                        )?
                    }
                }
                Request::Save { grants } => {
                    tx.execute(
                        "INSERT OR REPLACE INTO history_permission VALUES(1,?,?)",
                        params![grants.codex, grants.claude],
                    )?;
                }
                _ => {}
            }
            tx.commit()?;
        }
        state.grants = permissions(&db)?;
        if matches!(request, Request::Start)
            && !state.running
            && let Some(grants) = state.grants
            && (grants.codex || grants.claude)
        {
            let id = GENERATION.fetch_add(1, Ordering::AcqRel) + 1;
            *state = Status {
                running: true,
                grants: Some(grants),
                ..Default::default()
            };
            std::thread::Builder::new()
                .name("usage-import".into())
                .spawn(move || {
                    // On Linux nice values are per thread. Never renice the host or a runtime worker.
                    #[cfg(target_os = "linux")]
                    {
                        unsafe extern "C" {
                            fn nice(increment: i32) -> i32;
                        }
                        // SAFETY: nice takes only an integer and applies to this dedicated thread.
                        unsafe {
                            nice(10);
                        }
                    }
                    let mut progress = Status {
                        running: true,
                        grants: Some(grants),
                        ..Default::default()
                    };
                    if let Some(home) = env::home_dir() {
                        let roots = roots(&home, grants);
                        scan(&mut db, &roots, id, &mut progress);
                    }
                    progress.running = false;
                    publish(id, &progress);
                })
                .map_err(|_| {
                    state.running = false;
                    Error::Storage
                })?;
        }
        Ok(Json(state.clone()))
    })
    .await
    .map_err(|_| Error::Storage)?
}
fn publish(id: u64, state: &Status) {
    if let Ok(mut guard) = STATUS.lock()
        && current(id)
    {
        *guard = Some(state.clone());
    }
}
fn roots(home: &Path, g: Grants) -> Vec<(&'static str, PathBuf)> {
    let mut paths = vec![];
    let base = |key: &str, folder: &str| {
        env::var_os(key)
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .unwrap_or_else(|| home.join(folder))
    };
    if g.claude {
        paths.push((
            "claude",
            base("CLAUDE_CONFIG_DIR", ".claude").join("projects"),
        ));
    }
    if g.codex {
        for sub in ["sessions", "archived_sessions"] {
            paths.push(("codex", base("CODEX_HOME", ".codex").join(sub)));
        }
    }
    paths
}
fn hash(data: impl AsRef<[u8]>) -> String {
    use std::fmt::Write;
    let mut output = String::with_capacity(64);
    for byte in Sha256::digest(data) {
        let _ = write!(output, "{byte:02x}");
    }
    output
}
pub fn session(provider: &str, id: &str) -> String {
    hash(format!("{provider}\0{id}"))
}

#[derive(Default, Serialize, Deserialize)]
struct Cursor {
    session: Option<String>,
    model: Option<String>,
    total: Option<Counts>,
    last: Option<String>,
}
#[derive(Default, Serialize, Deserialize, Clone, Copy, PartialEq)]
struct Counts {
    input_tokens: i64,
    #[serde(default)]
    cached_input_tokens: i64,
    #[serde(default)]
    cache_write_input_tokens: Option<i64>,
    output_tokens: i64,
}
impl Counts {
    fn difference(self, before: Self) -> Self {
        if self.input_tokens < before.input_tokens
            || self.output_tokens < before.output_tokens
            || self.cached_input_tokens < before.cached_input_tokens
        {
            return self;
        }
        Self {
            input_tokens: self.input_tokens - before.input_tokens,
            cached_input_tokens: self.cached_input_tokens - before.cached_input_tokens,
            cache_write_input_tokens: self
                .cache_write_input_tokens
                .map(|n| (n - before.cache_write_input_tokens.unwrap_or(0)).max(0)),
            output_tokens: self.output_tokens - before.output_tokens,
        }
    }
    fn valid(self) -> bool {
        (0..=1_000_000_000_000).contains(&self.input_tokens)
            && (0..=self.input_tokens).contains(&self.cached_input_tokens)
            && self
                .cache_write_input_tokens
                .is_none_or(|n| (0..=self.input_tokens - self.cached_input_tokens).contains(&n))
            && (0..=1_000_000_000_000).contains(&self.output_tokens)
    }
}
#[derive(Deserialize)]
struct Claude {
    r#type: String,
    timestamp: String,
    #[serde(rename = "sessionId")]
    session: String,
    #[serde(rename = "requestId")]
    request: Option<String>,
    message: Message,
}
#[derive(Deserialize)]
struct Message {
    id: String,
    model: String,
    usage: Usage,
}
#[derive(Deserialize)]
struct Usage {
    input_tokens: i64,
    output_tokens: i64,
    cache_read_input_tokens: Option<i64>,
    cache_creation_input_tokens: Option<i64>,
    cache_creation: Option<Creation>,
}
#[derive(Deserialize)]
struct Creation {
    ephemeral_1h_input_tokens: Option<i64>,
    ephemeral_5m_input_tokens: Option<i64>,
}
#[derive(Deserialize)]
struct Codex {
    r#type: String,
    timestamp: Option<String>,
    payload: Payload,
}
#[derive(Deserialize)]
struct Payload {
    r#type: Option<String>,
    id: Option<String>,
    model: Option<String>,
    info: Option<Info>,
}
#[derive(Deserialize)]
struct Info {
    last_token_usage: Option<Counts>,
    total_token_usage: Option<Counts>,
}
struct Entry {
    key: String,
    session: String,
    model: Option<String>,
    date: String,
    n: Counts,
    writes: Option<i64>,
    hour: Option<i64>,
}
fn model(id: String) -> Option<String> {
    (!id.is_empty()
        && id.len() <= 120
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._:-".contains(&c)))
    .then_some(id)
}
fn parse(provider: &str, line: &[u8], state: &mut Cursor) -> Option<Entry> {
    if provider == "claude" {
        let c: Claude = serde_json::from_slice(line).ok()?;
        if c.r#type != "assistant" || c.session.is_empty() || c.message.id.is_empty() {
            return None;
        }
        let u = c.message.usage;
        let cached = u.cache_read_input_tokens.unwrap_or(0);
        let hour = u
            .cache_creation
            .as_ref()
            .and_then(|x| x.ephemeral_1h_input_tokens);
        let short = u.cache_creation.and_then(|x| x.ephemeral_5m_input_tokens);
        let writes = u
            .cache_creation_input_tokens
            .or_else(|| short?.checked_add(hour?));
        let w = writes.unwrap_or(0);
        if w < 0 || hour.is_some_and(|h| h < 0 || h > w) || u.input_tokens < 0 {
            return None;
        }
        let n = Counts {
            input_tokens: u.input_tokens.checked_add(cached)?.checked_add(w)?,
            cached_input_tokens: cached,
            cache_write_input_tokens: writes,
            output_tokens: u.output_tokens,
        };
        // The CLI writes placeholder replies for local errors. They used no model.
        if !n.valid() || n.input_tokens == 0 && n.output_tokens == 0 {
            return None;
        }
        return Some(Entry {
            key: hash(serde_json::to_vec(&("claude", c.message.id, c.request)).ok()?),
            session: session(provider, &c.session),
            model: model(c.message.model),
            date: c.timestamp,
            n,
            writes,
            hour: hour
                .or_else(|| short.filter(|v| *v <= w && *v >= 0).map(|v| w - v))
                .or((w == 0).then_some(0)),
        });
    }
    let c: Codex = serde_json::from_slice(line).ok()?;
    let p = c.payload;
    match c.r#type.as_str() {
        "session_meta" => {
            *state = Cursor {
                session: Some(session(provider, &p.id.filter(|s| !s.is_empty())?)),
                ..Default::default()
            };
            None
        }
        "turn_context" => {
            state.model = p.model.and_then(model);
            None
        }
        "event_msg" if p.r#type.as_deref() == Some("token_count") => {
            let date = c.timestamp?;
            let info = p.info?;
            let total = info.total_token_usage.filter(|v| v.valid());
            if total.is_some() && state.total == total {
                return None;
            }
            let n = info
                .last_token_usage
                .or_else(|| Some(total?.difference(state.total.unwrap_or_default())))?;
            if !n.valid() {
                return None;
            }
            // A fork copies old events verbatim, including their timestamps, into a new session.
            let key = hash(serde_json::to_vec(&("codex", &date, total.unwrap_or(n))).ok()?);
            if state.last.as_ref() == Some(&key) {
                return None;
            }
            state.last = Some(key.clone());
            state.total = total;
            Some(Entry {
                key,
                session: state.session.clone()?,
                model: state.model.clone(),
                date,
                n,
                writes: n.cache_write_input_tokens,
                // Codex does not say how long a write lives. Price it as the short one.
                hour: Some(0),
            })
        }
        _ => None,
    }
}

const LIMIT: usize = 4 * 1024 * 1024;
fn line(reader: &mut impl BufRead, buf: &mut Vec<u8>) -> std::io::Result<Option<usize>> {
    use std::io::Read;
    buf.clear();
    let n = reader.by_ref().take(LIMIT as u64).read_until(b'\n', buf)?;
    if buf.last() == Some(&b'\n') {
        return Ok(Some(n));
    }
    if n < LIMIT {
        // A writer may still be appending the last record. Retry incomplete JSON on growth.
        return Ok(
            (n > 0 && serde_json::from_slice::<serde::de::IgnoredAny>(buf).is_ok()).then_some(n),
        );
    }
    Ok(Some(n + reader.skip_until(b'\n')?))
}
fn candidate(provider: &str, line: &[u8]) -> bool {
    let Ok(text) = std::str::from_utf8(line) else {
        return false;
    };
    if provider == "claude" {
        text.contains("\"assistant\"") && text.contains("\"usage\"")
    } else {
        text.contains("\"token_count\"")
            || text.contains("\"turn_context\"")
            || text.contains("\"session_meta\"")
    }
}

fn scan(db: &mut Connection, roots: &[(&str, PathBuf)], id: u64, progress: &mut Status) {
    let mut files = vec![];
    for (provider, root) in roots {
        let mut dirs = vec![root.clone()];
        while let Some(dir) = dirs.pop() {
            if !current(id) {
                return;
            }
            if !dir.symlink_metadata().is_ok_and(|m| m.is_dir()) {
                continue;
            }
            let Ok(entries) = fs::read_dir(dir) else {
                progress.skipped += 1;
                continue;
            };
            for entry in entries.flatten() {
                let Ok(kind) = entry.file_type() else {
                    continue;
                };
                let path = entry.path();
                if kind.is_dir() {
                    dirs.push(path)
                } else if kind.is_file() && path.extension().is_some_and(|e| e == "jsonl") {
                    files.push((*provider, path));
                }
            }
        }
    }
    progress.total = files.len();
    files.sort();
    for (provider, path) in files {
        if !current(id) {
            return;
        }
        if scan_file(db, provider, &path, id, progress).is_err() {
            progress.skipped += 1;
        }
        progress.files += 1;
        publish(id, progress);
    }
}
fn scan_file(
    db: &mut Connection,
    provider: &str,
    path: &Path,
    id: u64,
    progress: &mut Status,
) -> Result<()> {
    if !path.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return Err(Error::Storage);
    }
    let mut file = File::open(path).map_err(|_| Error::Storage)?;
    let meta = file.metadata().map_err(|_| Error::Storage)?;
    if !meta.is_file() {
        return Ok(());
    }
    #[cfg(unix)]
    let identity = {
        use std::os::unix::fs::MetadataExt;
        format!("{}:{}:{:?}", meta.dev(), meta.ino(), meta.created())
    };
    #[cfg(not(unix))]
    let identity = format!("{:?}:{:?}", path, meta.created());
    let key = session(provider, &identity);
    let size = meta.len() as i64;
    let modified = format!("{:?}", meta.modified());
    let mut state = Cursor::default();
    let mut offset = 0;
    if let Some((old, time, pos, json)) = db
        .query_row(
            "SELECT size,modified,offset,state FROM history_cursor WHERE file=?",
            [&key],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, String>(3)?,
                ))
            },
        )
        .optional()?
    {
        if size == old && time == modified && pos == size {
            return Ok(());
        }
        if size > old || size == old && time == modified {
            offset = pos;
            state = serde_json::from_str(&json).unwrap_or_default();
        }
    }
    file.seek(SeekFrom::Start(offset as u64))
        .map_err(|_| Error::Storage)?;
    let mut reader = BufReader::with_capacity(128 * 1024, file);
    let mut buf = Vec::new();
    let mut batch = vec![];
    while current(id) {
        let start = offset;
        while current(id) && offset - start < 4 * 1024 * 1024 && batch.len() < 512 {
            let Some(len) = line(&mut reader, &mut buf).map_err(|_| Error::Storage)? else {
                break;
            };
            offset += len as i64;
            if len <= LIMIT
                && candidate(provider, &buf)
                && let Some(entry) = parse(provider, &buf, &mut state)
            {
                batch.push(entry)
            }
        }
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        if !current(id) {
            return Ok(());
        }
        {
            let mut insert=tx.prepare_cached("INSERT INTO history_usage(event,session,provider,model,created,input,cached,writes,hour,output)
 SELECT ?1,?2,?3,?4,unixepoch(?5),?6,?7,?8,?9,?10 WHERE unixepoch(?5) BETWEEN 0 AND unixepoch()+86400
 ON CONFLICT(event) DO UPDATE SET input=excluded.input,cached=excluded.cached,writes=excluded.writes,hour=excluded.hour,output=excluded.output,created=excluded.created,model=excluded.model
 WHERE excluded.provider='claude' AND excluded.created>=history_usage.created")?;
            for e in batch.drain(..) {
                insert.execute(params![
                    e.key,
                    e.session,
                    provider,
                    e.model,
                    e.date,
                    e.n.input_tokens,
                    e.n.cached_input_tokens,
                    e.writes,
                    e.hour,
                    e.n.output_tokens
                ])?;
            }
        }
        tx.execute(
            "INSERT OR REPLACE INTO history_cursor VALUES(?,?,?,?,?)",
            params![
                key,
                size,
                modified,
                offset,
                serde_json::to_string(&state).map_err(|_| Error::Storage)?
            ],
        )?;
        tx.commit()?;
        progress.bytes += (offset - start) as u64;
        if offset >= size || offset == start {
            break;
        }
        publish(id, progress);
        // Yield between small transactions so interactive writes get priority.
        std::thread::sleep(Duration::from_millis(1));
    }
    Ok(())
}
