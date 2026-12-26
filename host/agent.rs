use crate::{
    acp, claude, codex, folders,
    transport::{self, Models},
    workspace::{self, Error, Result},
};
use axum::{Json, extract::State};
use rusqlite::{Connection, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::{Duration, Instant},
};

#[derive(Deserialize)]
pub struct Request {
    project: i64,
    chat: i64,
    revision: Option<i64>,
    #[serde(flatten)]
    action: Action,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Action {
    Status,
    Connect {
        #[serde(default)]
        provider: Provider,
    },
    Disconnect,
    Cancel,
    Prompt {
        body: String,
        model: Option<String>,
        effort: Option<String>,
    },
}

#[derive(Default, Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Provider {
    #[default]
    Acp,
    Codex,
    Claude,
    Antigravity,
    Copilot,
}

enum Client {
    Acp(acp::Client),
    Codex(codex::Client),
    Claude(claude::Client),
}

impl Client {
    fn alive(&mut self) -> bool {
        match self {
            Self::Acp(c) => c.io.alive(),
            Self::Codex(c) => c.io.alive(),
            Self::Claude(c) => c.io.alive(),
        }
    }
    fn models(&self) -> &Models {
        match self {
            Self::Acp(c) => &c.models,
            Self::Codex(c) => &c.models,
            Self::Claude(c) => &c.models,
        }
    }
    fn prompt(
        &mut self,
        body: &str,
        model: Option<&str>,
        effort: Option<&str>,
        progress: impl FnMut(&str) -> bool,
    ) -> transport::Result<()> {
        match self {
            Self::Acp(c) => c.prompt(body, model, effort, progress),
            Self::Codex(c) => c.prompt(body, model, effort, progress),
            Self::Claude(c) => c.prompt(body, model, effort, progress),
        }
    }
}

#[derive(Clone, Serialize)]
pub struct Status {
    provider: Provider,
    effort: Option<String>,
    acp: Option<&'static str>,
    codex: Option<&'static str>,
    claude: Option<&'static str>,
    antigravity: Option<&'static str>,
    copilot: Option<&'static str>,
    phase: &'static str,
    error: Option<&'static str>,
    models: Models,
}

impl Status {
    fn offline(provider: Provider, error: Option<&'static str>) -> Self {
        Self {
            provider,
            effort: None,
            acp: acp::command().err(),
            codex: codex::command().err(),
            claude: claude::command().err(),
            antigravity: acp::antigravity().err(),
            copilot: acp::copilot().err(),
            phase: "offline",
            error,
            models: Models::default(),
        }
    }
}

struct Session {
    folder: String,
    cancel: Arc<AtomicBool>,
    status: Status,
    client: Option<Client>,
    touched: Instant,
}

#[derive(Default, Clone)]
pub struct Pool(Arc<Mutex<HashMap<i64, Session>>>);

fn finish(
    pool: &Pool,
    chat: i64,
    owner: &Arc<AtomicBool>,
    result: std::result::Result<Client, &'static str>,
) {
    let Ok(mut sessions) = pool.0.lock() else {
        return;
    };
    let Some(session) = sessions.get_mut(&chat) else {
        return;
    };
    if !Arc::ptr_eq(owner, &session.cancel) {
        return;
    }
    session.touched = Instant::now();
    match result {
        Ok(client) if !session.cancel.load(Ordering::Relaxed) => {
            session.status.phase = "ready";
            session.status.models = client.models().clone();
            session.client = Some(client);
        }
        Ok(_) => session.status = Status::offline(session.status.provider, Some("cancelled")),
        Err(e) => session.status = Status::offline(session.status.provider, Some(e)),
    }
}

fn start(
    db: &mut Connection,
    request: &Request,
    folder: &str,
    body: &str,
    model: Option<&str>,
) -> Result<i64> {
    if body.trim().is_empty() || body.chars().count() > 120_000 {
        return Err(Error::Invalid);
    }
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if tx.execute(
        "UPDATE settings SET revision=revision+1 WHERE revision=?",
        [request.revision],
    )? != 1
    {
        return Err(Error::Stale);
    }
    workspace::ensure_idle(&tx, request.project, Some(request.chat))?;
    if workspace::current_folder(&tx, request.project)? != folder {
        return Err(Error::Stale);
    }
    let inserted=tx.execute(
        "INSERT INTO messages(chat,body) SELECT id,? FROM chats WHERE id=? AND project=? AND archived=0",
        params![body,request.chat,request.project])?;
    if inserted != 1 {
        return Err(Error::Stale);
    }
    tx.execute(
        "INSERT INTO messages(chat,body) VALUES(?, '')",
        [request.chat],
    )?;
    let id = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO agent_replies(message,model,status) VALUES(?,?,'running')",
        params![id, model],
    )?;
    tx.commit()?;
    Ok(id)
}

fn store(db: &mut Connection, id: i64, body: &str, status: &str) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if tx.execute(
        "UPDATE agent_replies SET status=?,updated=unixepoch()
        WHERE message=? AND status='running' AND updated >= unixepoch()-30",
        params![status, id],
    )? != 1
    {
        return Err(Error::Stale);
    }
    tx.execute("UPDATE messages SET body=? WHERE id=?", params![body, id])?;
    if status != "running" {
        tx.execute("UPDATE settings SET revision=revision+1", [])?;
    }
    tx.commit()?;
    Ok(())
}

fn dispatch(pool: Pool, request: Request) -> Result<Status> {
    let mut db = workspace::connection(&folders::data_dir()?)?;
    let chat = request.chat;
    let folder: String = db.query_row(
        "SELECT p.folder FROM projects p JOIN chats c ON c.project=p.id
        WHERE p.id=? AND c.id=? AND p.archived=0 AND c.archived=0",
        params![request.project, chat],
        |r| r.get(0),
    )?;
    let mut sessions = pool.0.lock().map_err(|_| Error::Agent)?;
    let mut entry = sessions.get_mut(&chat);
    if let Some(s) = &mut entry {
        if s.client.as_mut().is_some_and(|client| !client.alive()) || s.folder != folder {
            s.cancel.store(true, Ordering::Relaxed);
            s.client = None;
            s.status = Status::offline(s.status.provider, Some("disconnected"));
        }
        s.touched = Instant::now();
    }
    match &request.action {
        Action::Status => Ok(entry
            .map(|s| s.status.clone())
            .unwrap_or_else(|| Status::offline(Provider::Acp, None))),
        Action::Connect { provider } => {
            if let Some(s) = entry
                && s.status.phase != "offline"
            {
                return Ok(s.status.clone());
            }
            if sessions.len() >= 16 {
                sessions.retain(|_, s| s.status.phase != "offline");
            }
            if sessions.len() >= 16 {
                return Err(Error::Running);
            }
            if folders::printable(&folders::resolve(&folder)?)? != folder {
                return Err(Error::Folder);
            }
            if db.query_row("SELECT revision FROM settings", [], |r| {
                r.get::<_, Option<i64>>(0)
            })? != request.revision
            {
                return Err(Error::Stale);
            }
            workspace::ensure_idle(&db, request.project, Some(chat))?;
            let provider = *provider;
            let mut status = Status::offline(provider, None);
            status.phase = "connecting";
            let cancel = Arc::new(AtomicBool::new(false));
            sessions.insert(
                chat,
                Session {
                    folder: folder.clone(),
                    cancel: cancel.clone(),
                    status: status.clone(),
                    client: None,
                    touched: Instant::now(),
                },
            );
            drop(sessions);
            thread::spawn(move || {
                let acp = |argv: transport::Result<Vec<String>>, required| {
                    acp::Client::connect(&folder, cancel.clone(), &argv?, required).map(Client::Acp)
                };
                let result = match provider {
                    Provider::Acp => acp(acp::command(), None),
                    Provider::Antigravity => acp(acp::antigravity(), Some(("mode", "default"))),
                    Provider::Copilot => acp(acp::copilot(), Some(("allow_all", "off"))),
                    Provider::Claude => {
                        claude::Client::connect(&folder, cancel.clone()).map(Client::Claude)
                    }
                    Provider::Codex => {
                        codex::Client::connect(&folder, cancel.clone()).map(Client::Codex)
                    }
                };
                finish(&pool, chat, &cancel, result);
            });
            Ok(status)
        }
        Action::Disconnect | Action::Cancel => {
            if let Some(s) = entry
                && matches!(s.status.phase, "running" | "connecting")
            {
                s.cancel.store(true, Ordering::Relaxed);
                return Ok(s.status.clone());
            }
            sessions.remove(&chat);
            Ok(Status::offline(Provider::Acp, None))
        }
        Action::Prompt {
            body,
            model,
            effort,
        } => {
            let s = entry.ok_or(Error::Agent)?;
            if s.status.phase != "ready" || s.client.is_none() {
                return Err(Error::Agent);
            }
            if folders::printable(&folders::resolve(&folder)?)? != folder {
                return Err(Error::Folder);
            }
            if let Some(id) = model
                && !s.status.models.choices.iter().any(|m| m.id == *id)
            {
                return Err(Error::Invalid);
            }
            let model = model.clone().or_else(|| s.status.models.current.clone());
            let choice = s
                .status
                .models
                .choices
                .iter()
                .find(|m| Some(&m.id) == model.as_ref());
            if let Some(value) = effort
                && !choice.is_some_and(|m| m.efforts.contains(value))
            {
                return Err(Error::Invalid);
            }
            let effort = effort
                .clone()
                .or_else(|| choice.and_then(|m| m.default_effort.clone()));
            let id = start(&mut db, &request, &folder, body, model.as_deref())?;
            let cancel = s.cancel.clone();
            let mut client = s.client.take().ok_or(Error::Agent)?;
            s.status.phase = "running";
            s.status.effort = effort.clone();
            let status = s.status.clone();
            let body = body.clone();
            drop(sessions);
            thread::spawn(move || {
                let mut reply = String::new();
                let mut last = Instant::now();
                let result = client.prompt(&body, model.as_deref(), effort.as_deref(), |text| {
                    if reply.len() == text.len() && last.elapsed() < Duration::from_secs(5) {
                        return true;
                    }
                    reply.clear();
                    reply.push_str(text);
                    last = Instant::now();
                    store(&mut db, id, text, "running").is_ok()
                });
                let outcome = match result {
                    Ok(()) if reply.is_empty() => "emptyReply",
                    Ok(()) => "complete",
                    Err(e) => e,
                };
                let result = if store(&mut db, id, &reply, outcome).is_err() {
                    Err("interrupted")
                } else {
                    result.map(|_| client)
                };
                finish(&pool, chat, &cancel, result);
            });
            Ok(status)
        }
    }
}

impl Pool {
    pub fn prune(&self, db: &Connection) {
        if let Ok(mut sessions) = self.0.lock() {
            sessions.retain(|id, s| {
                let keep: bool = db
                    .query_row(
                        "SELECT EXISTS(SELECT 1 FROM chats c JOIN projects p ON p.id=c.project
                    WHERE c.id=? AND c.archived=0 AND p.archived=0 AND p.folder=?)",
                        params![id, s.folder],
                        |r| r.get(0),
                    )
                    .unwrap_or(false);
                if !keep {
                    s.cancel.store(true, Ordering::Relaxed);
                }
                keep
            });
        }
    }

    pub fn new() -> Self {
        let pool = Self::default();
        let weak = Arc::downgrade(&pool.0);
        thread::spawn(move || {
            loop {
                thread::sleep(Duration::from_secs(60));
                let Some(pool) = weak.upgrade() else { break };
                if let Ok(mut sessions) = pool.lock() {
                    sessions.retain(|_, s| {
                        s.status.phase == "running"
                            || s.touched.elapsed() < Duration::from_secs(900)
                    });
                }
            }
        });
        pool
    }
}

pub async fn handle(
    State(pool): State<Pool>,
    Json(request): Json<Request>,
) -> Result<Json<Status>> {
    tokio::task::spawn_blocking(move || dispatch(pool, request).map(Json))
        .await
        .map_err(|_| Error::Agent)?
}
