use crate::{
    agent::Pool,
    attachments, folders,
    standalone::{self, GROUP},
};
use axum::extract::State;
use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path};

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    Folder,
    Duplicate,
    PendingDrafts,
    LinkedChat,
    Running,
    Agent,
    Terminal,
    Git,
    Worktree,
    DirtyWorktree,
    ChangedBranch,
    GhMissing,
    GhLogin,
    GhRate,
    GhRefused,
    GitLimit,
    GitTimeout,
    Editor,
    Unauthorized,
    ProfileUnavailable,
    Forbidden,
    TerminalOpen,
    Invalid,
    ModelUnavailable,
    ModelRequired,
    BillingRequired,
    Quota,
    Stale,
    NewerDatabase,
    BackupFailed,
    UpgradeFailed,
    Storage,
}

impl From<rusqlite::Error> for Error {
    fn from(error: rusqlite::Error) -> Self {
        match error {
            rusqlite::Error::QueryReturnedNoRows => Error::Stale,
            _ => Error::Storage,
        }
    }
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let status = match self {
            Self::Folder | Self::Invalid | Self::ModelUnavailable | Self::ModelRequired => {
                StatusCode::BAD_REQUEST
            }
            Self::Worktree
            | Self::DirtyWorktree
            | Self::ChangedBranch
            | Self::TerminalOpen
            | Self::LinkedChat
            | Self::PendingDrafts
            | Self::Duplicate
            | Self::Running
            | Self::Agent
            | Self::BillingRequired
            | Self::Quota
            | Self::Stale => StatusCode::CONFLICT,
            Self::ProfileUnavailable | Self::Forbidden | Self::GhRefused => StatusCode::FORBIDDEN,
            Self::Unauthorized => StatusCode::UNAUTHORIZED,
            Self::GhMissing | Self::GhLogin | Self::GhRate | Self::Git | Self::Editor => {
                StatusCode::SERVICE_UNAVAILABLE
            }
            Self::GitTimeout => StatusCode::GATEWAY_TIMEOUT,
            Self::GitLimit => StatusCode::PAYLOAD_TOO_LARGE,
            Self::Terminal
            | Self::Storage
            | Self::NewerDatabase
            | Self::BackupFailed
            | Self::UpgradeFailed => StatusCode::INTERNAL_SERVER_ERROR,
        };
        (status, Json(self)).into_response()
    }
}

#[derive(Deserialize)]
struct FirstDraft {
    id: String,
    #[serde(default)]
    note: bool,
    body: String,
    files: Vec<crate::attachments::Attachment>,
    objective: Option<String>,
}

#[derive(Deserialize)]
pub struct Request {
    revision: Option<i64>,
    project: Option<i64>,
    chat: Option<i64>,
    action: Action,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Action {
    Load,
    Objective {
        text: Option<String>,
        paused: bool,
    },
    Recall {
        message: i64,
        rewind: bool,
        latest: i64,
    },
    Fork {
        message: i64,
        title: String,
    },
    Root {
        folder: Option<String>,
    },
    Add {
        #[serde(default)]
        init: bool,
        name: String,
        folder: Option<String>,
        shared: bool,
    },
    Edit {
        name: String,
        folder: String,
        shared: bool,
    },
    Pin {
        value: bool,
    },
    ArchiveProject {
        value: bool,
    },
    RemoveProject,
    NewChat {
        first: Option<FirstDraft>,
        parent: Option<i64>,
        checkout: Option<crate::worktree::Choice>,
        title: String,
    },
    MoveChat {
        #[serde(default)]
        bulk: bool,
        destination: i64,
        keep: bool,
    },
    Rename {
        title: String,
    },
    PinChat {
        value: bool,
    },
    CompletionException {
        value: bool,
    },
    ArchiveChat {
        value: bool,
    },
    RemoveChat,
    /// Without a kind the conversation returns to the active list.
    Shelve {
        kind: Option<String>,
        until: Option<i64>,
    },
    SaveCommand {
        id: Option<i64>,
        name: String,
        icon: String,
        command: String,
    },
    RemoveCommand {
        id: i64,
    },
    Message {
        body: String,
    },
}

#[derive(Serialize)]
struct Project {
    id: i64,
    name: String,
    folder: String,
    shared: bool,
    pinned: bool,
    archived: bool,
}
#[derive(Serialize)]
struct Chat {
    branch_of: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    parent: Option<i64>,
    id: i64,
    project: i64,
    title: String,
    archived: bool,
    pinned: bool,
    exempt: bool,
    running: bool,
    linked: bool,
    activity: i64,
    latest: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    folder: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    shelf: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    until: Option<i64>,
}
#[derive(Serialize)]
struct Command {
    id: i64,
    name: String,
    icon: String,
    command: String,
}
#[derive(Serialize)]
struct Message {
    #[serde(skip_serializing_if = "Option::is_none")]
    profile: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    objective: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    plan: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    checkpoint: Option<String>,
    id: i64,
    body: String,
    created: i64,
    status: Option<String>,
    model: Option<String>,
    /// How long a finished reply took. Interrupted runs have no trustworthy end.
    #[serde(skip_serializing_if = "Option::is_none")]
    seconds: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    steps: Option<Box<serde_json::value::RawValue>>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    attachments: Vec<serde_json::Value>,
}
#[derive(Serialize)]
struct Objective {
    text: String,
    paused: bool,
}

pub(crate) fn active_objective(db: &Connection, chat: i64) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT text FROM objectives o JOIN chats c ON c.id=o.chat
        WHERE o.chat=? AND c.parent IS NULL AND NOT o.paused",
            [chat],
            |r| r.get(0),
        )
        .optional()?)
}

#[derive(Serialize)]
pub struct Snapshot {
    actions: Vec<Command>,
    objective: Option<Objective>,
    boundaries: Vec<i64>,
    revision: i64,
    root: Option<String>,
    projects: Vec<Project>,
    chats: Vec<Chat>,
    project: Option<i64>,
    chat: Option<i64>,
    available: bool,
    repository: bool,
    editors: Vec<&'static str>,
    messages: Vec<Message>,
}

pub(crate) fn title(input: &str) -> Result<&str> {
    let value = input.trim();
    if value.is_empty() || value.chars().count() > 100 || value.chars().any(char::is_control) {
        return Err(Error::Invalid);
    }
    Ok(value)
}

fn check_folder(db: &Connection, path: &str, shared: bool, except: Option<i64>) -> Result<String> {
    let resolved = folders::resolve(path)?;
    standalone::separate(&resolved)?;
    let folder = folders::printable(&resolved)?;
    if !shared
        && db.query_row(
            "SELECT EXISTS(SELECT 1 FROM projects WHERE folder=? AND id IS NOT ?)",
            params![folder, except],
            |row| row.get::<_, bool>(0),
        )?
    {
        return Err(Error::Duplicate);
    }
    Ok(folder)
}

pub(crate) fn current_folder(db: &Connection, id: i64) -> Result<String> {
    if id == GROUP {
        return Err(Error::Stale);
    }
    Ok(db.query_row(
        "SELECT folder FROM projects WHERE id=? AND archived=0",
        [id],
        |r| r.get(0),
    )?)
}

pub(crate) fn effective_folder(db: &Connection, project: i64, chat: Option<i64>) -> Result<String> {
    let Some(chat) = chat else {
        return current_folder(db, project);
    };
    let folder: String = db.query_row(
        "SELECT folder FROM chat_folders WHERE project=? AND chat=?",
        params![project, chat],
        |r| r.get(0),
    )?;
    if project == GROUP {
        standalone::check(db, &folder)?;
    }
    Ok(folder)
}

pub(crate) fn ensure_idle(db: &Connection, project: i64, chat: Option<i64>) -> Result<()> {
    let running: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_replies a JOIN messages m ON m.id=a.message
         JOIN chats c ON c.id=m.chat WHERE c.project=? AND (? IS NULL OR c.id=?)
         AND a.status='running' AND a.updated >= unixepoch()-30)",
        params![project, chat, chat],
        |r| r.get(0),
    )?;
    if running { Err(Error::Running) } else { Ok(()) }
}

fn recall(
    db: &Connection,
    project: i64,
    chat: i64,
    message: i64,
    rewind: bool,
    latest: i64,
) -> Result<()> {
    let folder = effective_folder(db, project, Some(chat))?;
    folders::resolve(&folder)?;
    // Only a prompt followed immediately by an agent reply is a sent request.
    let body: String = db.query_row(
        "SELECT m.body FROM messages m JOIN chats c ON m.chat=c.id
         WHERE c.project=? AND c.id=? AND c.archived=0 AND m.id=?
         AND (SELECT max(id) FROM messages WHERE chat=c.id)=?
         AND NOT EXISTS(SELECT 1 FROM agent_replies WHERE message=m.id)
         AND EXISTS(SELECT 1 FROM agent_replies WHERE message=(
             SELECT min(id) FROM messages WHERE chat=c.id AND id>m.id))",
        params![project, chat, message, latest],
        |r| r.get(0),
    )?;
    let files: String = db.query_row(
        "SELECT json_group_array(json_object('name',name,'mime',mime,'data',data) ORDER BY id)
         FROM attachments WHERE message=?",
        [message],
        |r| r.get(0),
    )?;
    if db.execute(
        "INSERT INTO drafts(chat,folder,version,body,files)
         SELECT ?1,?2,1,?3,?4 WHERE NOT EXISTS(SELECT 1 FROM followups WHERE chat=?1)
         ON CONFLICT(chat) DO UPDATE SET version=version+1,body=excluded.body,files=excluded.files
         WHERE drafts.folder=excluded.folder AND drafts.body='' AND drafts.files='[]'",
        params![chat, folder, body, files],
    )? != 1
    {
        return Err(Error::PendingDrafts);
    }
    if rewind {
        db.execute(
            "DELETE FROM messages WHERE chat=? AND id>=?",
            params![chat, message],
        )?;
    }
    Ok(())
}

fn fork(db: &Connection, project: i64, chat: i64, message: i64, name: &str) -> Result<i64> {
    folders::resolve(&effective_folder(db, project, Some(chat))?)?;
    if db.execute(
        "INSERT INTO chats(project,title)
        SELECT project,? FROM chats WHERE project=? AND id=? AND archived=0
        AND EXISTS(SELECT 1 FROM messages WHERE chat=chats.id AND id=?)",
        params![name, project, chat, message],
    )? != 1
    {
        return Err(Error::Stale);
    }
    let branch = db.last_insert_rowid();
    db.execute("INSERT INTO checkouts(chat,folder,base,branch) SELECT ?,folder,base,branch FROM checkouts WHERE chat=?",params![branch,chat])?;
    let mut history = db.prepare("SELECT id FROM messages WHERE chat=? AND id<=? ORDER BY id")?;
    let ids = history
        .query_map(params![chat, message], |r| r.get::<_, i64>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let mut last = 0;
    for id in ids {
        db.execute("INSERT INTO messages(chat,body,created) SELECT ?,body,created FROM messages WHERE id=?",params![branch,id])?;
        last = db.last_insert_rowid();
        for sql in [
            "INSERT INTO agent_replies(message,model,status,updated) SELECT ?,model,CASE WHEN status='running' THEN 'interrupted' ELSE status END,updated FROM agent_replies WHERE message=?",
            "INSERT INTO message_objectives(message,text) SELECT ?,text FROM message_objectives WHERE message=?",
            "INSERT INTO session_boundaries(message) SELECT ? FROM session_boundaries WHERE message=?",
            "INSERT INTO proposals(message) SELECT ? FROM proposals WHERE message=?",
            "INSERT INTO agent_steps(message,steps) SELECT ?,steps FROM agent_steps WHERE message=?",
            "INSERT INTO attachments(message,name,mime,data) SELECT ?,name,mime,data FROM attachments WHERE message=? ORDER BY id",
        ] {
            db.execute(sql, params![last, id])?;
        }
    }
    db.execute(
        "INSERT INTO branches(chat,parent,inherited_through) VALUES(?,?,?)",
        params![branch, chat, last],
    )?;
    Ok(branch)
}

fn apply(db: &Connection, data: &Path, request: &mut Request) -> Result<()> {
    let project = request.project.unwrap_or_default();
    let chat = request.chat.unwrap_or_default();
    if project == GROUP
        && matches!(
            request.action,
            Action::Edit { .. }
                | Action::ArchiveProject { .. }
                | Action::Pin { .. }
                | Action::RemoveProject
                | Action::SaveCommand { .. }
                | Action::RemoveCommand { .. }
                | Action::Fork { .. }
                | Action::MoveChat { keep: true, .. }
        )
    {
        return Err(Error::Forbidden);
    }
    match request.action {
        Action::RemoveProject | Action::ArchiveProject { .. } | Action::Edit { .. } => {
            ensure_idle(db, project, None)?;
        }
        Action::Recall { .. }
        | Action::Fork { .. }
        | Action::RemoveChat
        | Action::ArchiveChat { .. }
        | Action::Message { .. } => {
            ensure_idle(db, project, Some(chat))?;
        }
        _ => {}
    }
    if matches!(
        request.action,
        Action::RemoveChat | Action::ArchiveChat { value: true }
    ) {
        let mut children = db.prepare("SELECT id FROM chats WHERE parent=?")?;
        for child in children.query_map([chat], |r| r.get(0))? {
            ensure_idle(db, project, Some(child?))?;
        }
    }
    let changed = match &request.action {
        Action::Load => return Ok(()),
        Action::Root { folder } => {
            let path = folder.as_deref().map(folders::resolve).transpose()?;
            let path = path.as_deref().map(folders::printable).transpose()?;
            db.execute("UPDATE settings SET project_root=?", [path])?
        }
        Action::Add {
            init,
            name,
            folder,
            shared,
        } => {
            let name = title(name)?;
            let path = if let Some(folder) = folder {
                check_folder(db, folder, *shared, None)?
            } else {
                let root: Option<String> =
                    db.query_row("SELECT project_root FROM settings", [], |r| r.get(0))?;
                let base = match root {
                    Some(path) => folders::resolve(&path)?,
                    None => data.join("projects"),
                };
                crate::brain::outside(db, &base)?;
                if base.exists() {
                    standalone::separate(&fs::canonicalize(&base).map_err(|_| Error::Folder)?)?;
                }
                let folder = folders::create(&base, name)?;
                if *init {
                    crate::git::run(Path::new(&folder), &["init", "-q"])?;
                }
                folder
            };
            db.execute(
                "INSERT INTO projects(name,folder,shared) VALUES(?,?,?)",
                params![name, path, shared],
            )?;
            request.project = Some(db.last_insert_rowid());
            request.chat = None;
            1
        }
        Action::Edit {
            name,
            folder,
            shared,
        } => {
            let path = check_folder(db, folder, *shared, Some(project))?;
            if path != current_folder(db, project)? {
                let pending: bool = db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM chats c WHERE c.project=? AND c.id NOT IN (SELECT chat FROM checkouts) AND
                    (EXISTS(SELECT 1 FROM drafts d WHERE d.chat=c.id AND (d.body!='' OR d.files!='[]'))
                     OR EXISTS(SELECT 1 FROM followups f WHERE f.chat=c.id)))",
                    [project],
                    |r| r.get(0),
                )?;
                if pending {
                    return Err(Error::PendingDrafts);
                }
                db.execute(
                    "DELETE FROM drafts WHERE chat IN (SELECT id FROM chats WHERE project=?) AND chat NOT IN (SELECT chat FROM checkouts)",
                    [project],
                )?;
            }
            db.execute(
                "UPDATE projects SET name=?,folder=?,shared=? WHERE id=? AND archived=0",
                params![title(name)?, path, shared, project],
            )?
        }
        Action::Pin { value } => db.execute(
            "UPDATE projects SET pinned=? WHERE id=? AND archived=0",
            params![value, project],
        )?,
        Action::ArchiveProject { value } => db.execute(
            "UPDATE projects SET archived=? WHERE id=?",
            params![value, project],
        )?,
        Action::RemoveProject => db.execute("DELETE FROM projects WHERE id=?", [project])?,
        Action::Recall {
            message,
            rewind,
            latest,
        } => {
            recall(db, project, chat, *message, *rewind, *latest)?;
            1
        }
        Action::Fork {
            message,
            title: name,
        } => {
            request.chat = Some(fork(db, project, chat, *message, title(name)?)?);
            1
        }
        Action::NewChat {
            title: name,
            checkout,
            parent,
            first,
        } => {
            if let Some(owner) = parent
                && (*owner != chat || !db.query_row(
                    "SELECT EXISTS(SELECT 1 FROM chats WHERE id=? AND project=? AND archived=0 AND parent IS NULL)",
                    params![owner,project], |r|r.get::<_,bool>(0)
                )?) {
                return Err(Error::Invalid);
            }
            let source = if project == GROUP {
                if checkout.is_some() || parent.is_some() || first.is_none() {
                    return Err(Error::Invalid);
                }
                db.execute("INSERT OR IGNORE INTO projects(id,name,folder,shared) VALUES(?,'Without a project','',0)",[GROUP])?;
                None
            } else {
                let path = current_folder(db, project)?;
                folders::resolve(&path)?;
                Some(path)
            };
            let initial = first
                .as_ref()
                .map(|draft| {
                    if parent.is_some()
                        || draft.id.len() != 36
                        || (draft.note && !draft.files.is_empty())
                        || draft.body.chars().count() > 120_000
                        || (draft.body.trim().is_empty() && draft.files.is_empty())
                        || draft.objective.as_ref().is_some_and(|text| {
                            text.trim().is_empty()
                                || text.chars().count() > 2000
                                || text.contains('\0')
                        })
                    {
                        return Err(Error::Invalid);
                    }
                    crate::outbox::encode(&draft.files)
                })
                .transpose()?;
            db.execute(
                "INSERT INTO chats(project,title,parent) VALUES(?,?,?)",
                params![project, title(name)?, parent],
            )?;
            let id = db.last_insert_rowid();
            if project == GROUP {
                standalone::create(db, data, id)?;
            } else if let Some(choice) = checkout {
                crate::worktree::assign(db, id, source.as_deref().ok_or(Error::Invalid)?, choice)?;
            }
            if let (Some(draft), Some(files)) = (first, initial) {
                let folder = effective_folder(db, project, Some(id))?;
                db.execute(
                    "INSERT INTO chat_activity(chat, first_request) VALUES (?,?)",
                    params![id, draft.id],
                )?;
                if draft.note {
                    db.execute(
                        "INSERT INTO messages(chat,body) VALUES(?,?)",
                        params![id, draft.body],
                    )?;
                } else {
                    db.execute(
                        "INSERT INTO drafts(chat,folder,version,body,files) VALUES(?,?,1,?,?)",
                        params![id, folder, draft.body, files],
                    )?;
                }
                if let Some(text) = &draft.objective {
                    db.execute(
                        "INSERT INTO objectives(chat,text,paused) VALUES(?,?,0)",
                        params![id, text],
                    )?;
                }
            }
            request.chat = Some(id);
            1
        }
        Action::MoveChat {
            destination,
            keep,
            bulk,
        } => {
            ensure_idle(db, project, Some(chat))?;
            let source = effective_folder(db, project, Some(chat))?;
            let target = current_folder(db, *destination)?;
            if project == *destination {
                return Err(Error::Invalid);
            }
            if db.query_row("SELECT EXISTS(SELECT 1 FROM chats WHERE (id=?1 AND parent IS NOT NULL) OR parent=?1)
                OR EXISTS(SELECT 1 FROM schedules WHERE chat=?1)",[chat],|r|r.get::<_,bool>(0))? {
                return Err(Error::LinkedChat);
            }
            let to = folders::resolve(&target)?;
            if folders::printable(&to)? != target {
                return Err(Error::Folder);
            }
            if (*bulk || *keep)
                && source != target
                && folders::printable(&folders::resolve(&source)?)? != source
            {
                return Err(Error::Folder);
            }
            if *keep && source != target {
                db.execute(
                    "INSERT OR IGNORE INTO checkouts(chat,folder,base) VALUES(?,?,'')",
                    params![chat, source],
                )?;
            } else {
                if source != target {
                    if db.query_row("SELECT EXISTS(SELECT 1 FROM drafts WHERE chat=?1 AND (body!='' OR files!='[]'))
                        OR EXISTS(SELECT 1 FROM followups WHERE chat=?1)",[chat],|r|r.get::<_,bool>(0))? {
                        return Err(Error::PendingDrafts);
                    }
                    db.execute("DELETE FROM drafts WHERE chat=?", [chat])?;
                }
                db.execute("DELETE FROM checkouts WHERE chat=?", [chat])?;
            }
            request.project = Some(*destination);
            db.execute(
                "UPDATE chats SET project=? WHERE id=? AND project=? AND archived=0",
                params![destination, chat, project],
            )?
        }
        Action::Rename { title: name } => db.execute(
            "UPDATE chats SET title=? WHERE id=? AND project=? AND archived=0
             AND project IN (SELECT id FROM projects WHERE archived=0)",
            params![title(name)?, chat, project],
        )?,
        Action::PinChat { value } | Action::CompletionException { value } => {
            let pin = matches!(request.action, Action::PinChat { .. });
            db.execute(
                "INSERT INTO organization(chat,pinned,exempt)
                 SELECT id,?3,?4 FROM chats WHERE id=?1 AND project=?2 AND archived=0
                 AND project IN (SELECT id FROM projects WHERE archived=0)
                 ON CONFLICT(chat) DO UPDATE SET
                   pinned=CASE WHEN ?5 THEN excluded.pinned ELSE pinned END,
                   exempt=CASE WHEN ?5 THEN exempt ELSE excluded.exempt END",
                params![chat, project, pin && *value, !pin && *value, pin],
            )?
        }
        Action::ArchiveChat { value } => db.execute(
            "UPDATE chats SET archived=? WHERE id=? AND project=?
             AND project IN (SELECT id FROM projects WHERE archived=0)",
            params![value, chat, project],
        )?,
        Action::RemoveChat => db.execute(
            "DELETE FROM chats WHERE id=? AND project=?",
            params![chat, project],
        )?,
        Action::Shelve { kind, until } => {
            let (latest, running): (i64, bool) = db.query_row(
                "SELECT coalesce(max(m.id),0),coalesce(max(a.status='running' AND a.updated>=unixepoch()-30),0)
                 FROM chats c JOIN projects p ON p.id=c.project LEFT JOIN messages m ON m.chat=c.id
                 LEFT JOIN agent_replies a ON a.message=m.id
                 WHERE c.id=? AND c.project=? AND c.archived=0 AND p.archived=0 HAVING count(c.id)>0",
                params![chat, project],
                |r| Ok((r.get(0)?, r.get(1)?)),
            ).optional()?.ok_or(Error::Stale)?;
            db.execute("DELETE FROM shelf WHERE chat=?", [chat])?;
            let Some(kind) = kind else {
                db.execute("INSERT OR REPLACE INTO idle_since(chat) VALUES(?)", [chat])?;
                return Ok(());
            };
            let snoozed = kind == "snoozed";
            if !matches!(kind.as_str(), "settled" | "snoozed" | "unread")
                || snoozed != until.is_some()
                || until.is_some_and(|at| at < 0)
            {
                return Err(Error::Invalid);
            }
            if running {
                return Err(Error::Running);
            }
            if kind != "unread" {
                db.execute(
                    "INSERT INTO chat_activity(chat,seen) VALUES(?1,?2)
                     ON CONFLICT(chat) DO UPDATE SET seen=max(seen,?2)",
                    params![chat, latest],
                )?;
            }
            db.execute(
                "INSERT INTO shelf VALUES(?,?,?,?)",
                params![chat, kind, latest, until],
            )?
        }
        Action::SaveCommand {
            id,
            name,
            icon,
            command,
        } => {
            let command = command.trim();
            // A line break would run a second command that the button does not show.
            if command.is_empty() || command.len() > 2000 || command.contains(char::is_control) {
                return Err(Error::Invalid);
            }
            if icon.is_empty() || icon.len() > 20 || !icon.chars().all(|c| c.is_ascii_alphabetic())
            {
                return Err(Error::Invalid);
            }
            current_folder(db, project)?;
            let name = title(name)?;
            match id {
                Some(id) => db.execute(
                    "UPDATE actions SET name=?,icon=?,command=? WHERE id=? AND project=?",
                    params![name, icon, command, id, project],
                )?,
                None => db.execute(
                    "INSERT INTO actions(project,name,icon,command) SELECT ?1,?2,?3,?4
                     WHERE (SELECT count(*) FROM actions WHERE project=?1)<20",
                    params![project, name, icon, command],
                )?,
            }
        }
        Action::RemoveCommand { id } => db.execute(
            "DELETE FROM actions WHERE id=? AND project=?",
            params![id, project],
        )?,
        Action::Objective { text, paused } => {
            if !db.query_row(
                "SELECT EXISTS(SELECT 1 FROM chats c JOIN chat_folders f ON f.chat=c.id
                WHERE c.id=? AND c.project=? AND c.parent IS NULL)",
                params![chat, project],
                |r| r.get::<_, bool>(0),
            )? {
                return Err(Error::Invalid);
            }
            match text {
                Some(text)
                    if !text.trim().is_empty()
                        && text.chars().count() <= 2000
                        && !text.contains('\0') =>
                {
                    db.execute(
                        "INSERT INTO objectives(chat,text,paused) VALUES(?,?,?)
                        ON CONFLICT(chat) DO UPDATE SET text=excluded.text,paused=excluded.paused",
                        params![chat, text, paused],
                    )?
                }
                None if !paused => db.execute("DELETE FROM objectives WHERE chat=?", [chat])?,
                _ => return Err(Error::Invalid),
            }
        }
        Action::Message { body } => {
            if body.trim().is_empty() || body.chars().count() > 120_000 {
                return Err(Error::Invalid);
            }
            folders::resolve(&effective_folder(db, project, Some(chat))?)?;
            db.execute(
                "INSERT INTO messages(chat,body)
                SELECT id,? FROM chats WHERE id=? AND project=? AND archived=0",
                params![body, chat, project],
            )?
        }
    };
    if changed != 1 {
        return Err(Error::Stale);
    }
    Ok(())
}

fn snapshot(db: &Connection, request: &Request) -> Result<Snapshot> {
    let (revision, root) = db.query_row("SELECT revision,project_root FROM settings", [], |r| {
        Ok((r.get(0)?, r.get(1)?))
    })?;
    let mut projects = db
        .prepare(
            "SELECT id,name,folder,shared,pinned,archived
             FROM projects ORDER BY pinned DESC,id DESC",
        )?
        .query_map([], |r| {
            Ok(Project {
                id: r.get(0)?,
                name: r.get(1)?,
                folder: r.get(2)?,
                shared: r.get(3)?,
                pinned: r.get(4)?,
                archived: r.get(5)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let chats = db
        .prepare(
            "SELECT c.id,c.project,c.title,c.archived,
             MAX(COALESCE(m.created,0),COALESCE(a.updated,0)),COALESCE(m.id,0),w.folder,c.parent,
             coalesce(o.pinned,0),coalesce(o.exempt,0),coalesce(a.status='running' AND a.updated>=unixepoch()-30,0),
             EXISTS(SELECT 1 FROM chats child WHERE child.parent=c.id) OR EXISTS(SELECT 1 FROM schedules WHERE chat=c.id),
             (SELECT parent FROM branches WHERE chat=c.id),h.kind,h.until
             FROM chats c LEFT JOIN organization o ON o.chat=c.id LEFT JOIN checkouts w ON w.chat=c.id LEFT JOIN messages m ON m.id=(
               SELECT id FROM messages WHERE chat=c.id ORDER BY id DESC LIMIT 1
             ) LEFT JOIN agent_replies a ON a.message=m.id
             LEFT JOIN shelf h ON h.chat=c.id AND h.latest=COALESCE(m.id,0) AND (h.until IS NULL OR h.until>unixepoch())
             ORDER BY c.id DESC",
        )?
        .query_map([], |r| {
            Ok(Chat {
                id: r.get(0)?,
                project: r.get(1)?,
                title: r.get(2)?,
                archived: r.get(3)?,
                activity: r.get(4)?,
                latest: r.get(5)?,
                folder: r.get(6)?,
                parent: r.get(7)?,
                pinned: r.get(8)?,
                exempt: r.get(9)?,
                running: r.get(10)?,
                linked: r.get(11)?,
                branch_of:r.get(12)?,
                shelf: r.get(13)?,
                until: r.get(14)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if request.project == Some(GROUP) && !projects.iter().any(|p| p.id == GROUP) {
        projects.push(Project {
            id: GROUP,
            name: "Without a project".into(),
            folder: String::new(),
            shared: false,
            pinned: false,
            archived: false,
        });
    }
    let selected = projects
        .iter()
        .find(|p| Some(p.id) == request.project && !p.archived);
    let project = selected.map(|p| p.id);
    let chat = chats
        .iter()
        .find(|c| Some(c.project) == project && Some(c.id) == request.chat && !c.archived)
        .map(|c| c.id);
    let folder = selected
        .and_then(|p| effective_folder(db, p.id, chat).ok())
        .and_then(|path| {
            folders::resolve(&path)
                .ok()
                .filter(|root| folders::printable(root).ok().as_ref() == Some(&path))
        });
    let mut messages = db
        .prepare(
            "SELECT m.id,m.body,m.created,
            CASE WHEN a.status='running' AND a.updated < unixepoch()-30 THEN 'interrupted'
            ELSE a.status END,a.model,s.steps,k.state,p.message IS NOT NULL,o.text,
            CASE WHEN a.status NOT IN ('running','interrupted') AND a.updated >= m.created
            THEN a.updated-m.created END,a.profile FROM messages m
            LEFT JOIN message_objectives o ON o.message=m.id
            LEFT JOIN proposals p ON p.message=m.id
            LEFT JOIN checkpoints k ON k.message=m.id
            LEFT JOIN agent_replies a ON a.message=m.id
            LEFT JOIN agent_steps s ON s.message=m.id
            WHERE m.chat=? ORDER BY m.id",
        )?
        .query_map([chat], |r| {
            Ok(Message {
                profile: r.get(10)?,
                objective: r.get(8)?,
                id: r.get(0)?,
                body: r.get(1)?,
                created: r.get(2)?,
                status: r.get(3)?,
                model: r.get(4)?,
                seconds: r.get(9)?,
                steps: r
                    .get::<_, Option<String>>(5)?
                    .and_then(|s| serde_json::from_str(&s).ok()),
                checkpoint: r.get(6)?,
                plan: r.get::<_, bool>(7)?.then_some(true),
                attachments: Vec::new(),
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    if let Some(chat) = chat {
        for (message, file) in attachments::list(db, chat)? {
            if let Some(message) = messages.iter_mut().find(|m| m.id == message) {
                message.attachments.push(file);
            }
        }
    }
    let boundaries=db.prepare("SELECT b.message FROM session_boundaries b JOIN messages m ON m.id=b.message WHERE m.chat=?")?.query_map([chat],|r|r.get(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    let objective = db
        .query_row(
            "SELECT text,paused FROM objectives WHERE chat=?",
            [chat],
            |r| {
                Ok(Objective {
                    text: r.get(0)?,
                    paused: r.get(1)?,
                })
            },
        )
        .optional()?;
    let actions = db
        .prepare("SELECT id,name,icon,command FROM actions WHERE project=? ORDER BY id")?
        .query_map([project], |r| {
            Ok(Command {
                id: r.get(0)?,
                name: r.get(1)?,
                icon: r.get(2)?,
                command: r.get(3)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(Snapshot {
        actions,
        objective,
        boundaries,
        revision,
        root,
        projects,
        chats,
        project,
        chat,
        available: folder.is_some() || (project == Some(GROUP) && chat.is_none()),
        editors: crate::editor::available(),
        repository: project != Some(GROUP) && folder.is_some_and(|p| p.join(".git").exists()),
        messages,
    })
}

fn run(db: &mut Connection, data: &Path, mut request: Request) -> Result<Snapshot> {
    let writing = !matches!(request.action, Action::Load);
    let tx = db.transaction_with_behavior(if writing {
        TransactionBehavior::Immediate
    } else {
        TransactionBehavior::Deferred
    })?;
    // A lost creation response must not create a second worktree or rename the first chat.
    if let Action::NewChat {
        first: Some(first), ..
    } = &request.action
        && let Some(id) = tx
            .query_row(
                "SELECT chat FROM chat_activity JOIN chats ON id=chat
            WHERE first_request=? AND project=? AND archived=0",
                params![first.id, request.project],
                |r| r.get(0),
            )
            .optional()?
    {
        request.chat = Some(id);
        return snapshot(&tx, &request);
    }
    if writing {
        // A second client may have changed the conversations covered by a removal confirmation.
        if tx.execute(
            "UPDATE settings SET revision=revision+1 WHERE revision=?",
            [request.revision],
        )? != 1
        {
            return Err(Error::Stale);
        }
        apply(&tx, data, &mut request)?;
        if matches!(request.action, Action::RemoveChat | Action::MoveChat { .. })
            && tx.execute(
                "DELETE FROM projects WHERE id=?1 AND NOT EXISTS(SELECT 1 FROM chats WHERE project=?1)",
                [GROUP],
            )? == 1
            && request.project == Some(GROUP)
        {
            request.project = None;
        }
    }
    let result = snapshot(&tx, &request)?;
    tx.commit()?;
    Ok(result)
}

const SCHEMA: i64 = 36;

pub(crate) fn connection(dir: &Path) -> Result<Connection> {
    let mut db = open(dir)?;
    migrate(&mut db)?;
    Ok(db)
}

pub(crate) fn current_connection(dir: &Path) -> Result<Connection> {
    let db = open(dir)?;
    db.execute_batch("PRAGMA foreign_keys=ON;")?;
    crate::maintenance::check_runtime(&db)?;
    if version(&db)? != SCHEMA {
        return Err(Error::Storage);
    }
    Ok(db)
}

pub(crate) fn open(dir: &Path) -> Result<Connection> {
    let mut options = fs::DirBuilder::new();
    options.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        options.mode(0o700);
    }
    options.create(dir).map_err(|_| Error::Storage)?;
    Ok(Connection::open(dir.join("workspace.sqlite3"))?)
}

fn version(db: &Connection) -> Result<i64> {
    Ok(db.query_row("PRAGMA user_version", [], |r| r.get(0))?)
}

pub(crate) fn backup(path: &Path, previous: i64) -> Result<String> {
    let dir = path.with_file_name("backups");
    let id = getrandom::u64().map_err(|_| Error::BackupFailed)?;
    let file = dir.join(format!("workspace-v{previous}-{id:016x}.sqlite3"));
    let pending = file.with_extension("partial");
    fs::create_dir_all(&dir).map_err(|_| Error::BackupFailed)?;
    let mut options = fs::OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(&pending).map_err(|_| Error::BackupFailed)?;
    let result = copy_database(path, &pending, previous)
        .and_then(|()| fs::rename(&pending, &file).map_err(|_| Error::BackupFailed));
    if result.is_err() {
        let _ = fs::remove_file(pending);
    }
    result?;
    Ok(file.file_name().unwrap().to_string_lossy().into_owned())
}

fn copy_database(path: &Path, pending: &Path, previous: i64) -> Result<()> {
    // The migration holds the writer lock. A separate reader includes committed WAL pages.
    let source = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    source.backup(rusqlite::MAIN_DB, pending, None::<fn(_)>)?;
    let copy = Connection::open(pending)?;
    if version(&copy)? != previous
        || copy.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))? != "ok"
    {
        return Err(Error::BackupFailed);
    }
    Ok(())
}

fn migrate(db: &mut Connection) -> Result<()> {
    crate::maintenance::check_runtime(db)?;
    migrate_for(db, false)
}

pub(crate) fn migrate_for(db: &mut Connection, trial: bool) -> Result<()> {
    db.execute_batch("PRAGMA foreign_keys=ON;")?;
    if version(db)? == SCHEMA && !trial {
        return Ok(());
    }
    let setup = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    // Another host may finish a migration while this connection waits for the lock.
    let previous = version(&setup)?;
    if previous == SCHEMA && !trial {
        return Ok(());
    }
    if previous > SCHEMA {
        return Err(Error::NewerDatabase);
    }
    let existing = previous != 0
        || setup.query_row("SELECT EXISTS(SELECT 1 FROM sqlite_schema)", [], |r| {
            r.get::<_, bool>(0)
        })?;
    if existing && previous != SCHEMA {
        let path = setup.path().ok_or(Error::BackupFailed)?;
        if !path.is_empty() {
            backup(Path::new(path), previous).map_err(|_| Error::BackupFailed)?;
        }
    }
    let activate = || -> Result<()> {
        if previous != SCHEMA {
            upgrade(&setup, previous)?;
        }
        if trial {
            crate::maintenance::validate(&setup)?;
        }
        setup.commit()?;
        Ok(())
    };
    activate().map_err(|_| {
        if existing {
            Error::UpgradeFailed
        } else {
            Error::Storage
        }
    })
}

fn upgrade(setup: &Connection, previous: i64) -> Result<()> {
    match previous {
        0..=2 => {
            setup.execute_batch(include_str!("schema.sql"))?;
            setup.execute_batch(include_str!("agent.sql"))?;
        }
        3 => setup.execute_batch("ALTER TABLE device_grants ADD COLUMN readable INTEGER NOT NULL DEFAULT 0 CHECK (readable IN (0,1))")?,
        4..SCHEMA => {}
        _ => return Err(Error::Storage),
    }
    if previous < 10 {
        setup.execute_batch(include_str!("steps.sql"))?;
        setup.execute_batch(include_str!("attachments.sql"))?;
        setup.execute_batch(include_str!("usage.sql"))?;
        setup.execute_batch(include_str!("outbox.sql"))?;
        setup.execute_batch(include_str!("checkpoint.sql"))?;
        setup.execute_batch(
            "ALTER TABLE agent_usage ADD COLUMN reasoning INTEGER;
         ALTER TABLE agent_usage ADD COLUMN processed INTEGER;
         ALTER TABLE agent_usage ADD COLUMN partial INTEGER NOT NULL DEFAULT 0;
         ALTER TABLE agent_usage ADD COLUMN cost_usd REAL;",
        )?;
    }
    setup.execute_batch(
        "CREATE TABLE IF NOT EXISTS session_boundaries(message INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE);
    CREATE TABLE IF NOT EXISTS branches (
        chat INTEGER PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
        parent INTEGER REFERENCES chats(id) ON DELETE SET NULL,
        inherited_through INTEGER NOT NULL
    )",
    )?;
    setup.execute_batch(
        "CREATE TABLE IF NOT EXISTS proposals (
        message INTEGER PRIMARY KEY REFERENCES agent_replies(message) ON DELETE CASCADE
    )",
    )?;
    if previous < 13 {
        setup.execute_batch(
            "CREATE TABLE checkouts (
        chat INTEGER PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
        folder TEXT NOT NULL, base TEXT NOT NULL, branch TEXT
    );
    CREATE INDEX checkout_folder ON checkouts(folder);
    CREATE VIEW chat_folders AS SELECT c.id AS chat,c.project,COALESCE(w.folder,p.folder) AS folder
        FROM chats c JOIN projects p ON p.id=c.project LEFT JOIN checkouts w ON w.chat=c.id
        WHERE c.archived=0 AND p.archived=0;",
        )?;
    }
    if previous < 14 {
        setup.execute_batch(
            "ALTER TABLE chats ADD COLUMN parent INTEGER REFERENCES chats(id) ON DELETE SET NULL;
        CREATE INDEX chat_parent ON chats(parent);",
        )?;
    }
    if previous < 15 {
        setup.execute_batch("ALTER TABLE settings ADD COLUMN brain TEXT")?;
    }
    if previous < 16 {
        setup.execute_batch(
            "CREATE TABLE moves (
        id INTEGER PRIMARY KEY, vault TEXT NOT NULL, path TEXT NOT NULL, target TEXT NOT NULL
    )",
        )?;
    }
    if previous < 17 {
        setup.execute_batch(include_str!("schedule.sql"))?;
    }
    setup.execute_batch(include_str!("moves.sql"))?;
    setup.execute_batch(
        "CREATE TABLE IF NOT EXISTS organization(
        chat INTEGER PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
        pinned INTEGER NOT NULL, exempt INTEGER NOT NULL)",
    )?;
    setup.execute_batch(
        "CREATE TABLE IF NOT EXISTS saved_prompts(
        id TEXT PRIMARY KEY, body TEXT NOT NULL, files TEXT NOT NULL, names TEXT NOT NULL,
        created INTEGER NOT NULL DEFAULT (unixepoch()))",
    )?;
    if previous < 21 {
        crate::profiles::upgrade(setup)?;
    }
    if previous < 22 {
        setup.execute_batch(include_str!("fallbacks.sql"))?;
    }
    if previous < 23
        && !setup
            .prepare("SELECT * FROM followups")?
            .column_names()
            .any(|s| s == "plan")
    {
        setup.execute_batch(
            "ALTER TABLE followups ADD COLUMN plan INTEGER NOT NULL DEFAULT 0 CHECK (plan IN (0,1))",
        )?;
    }
    setup.execute_batch(
        "CREATE TABLE IF NOT EXISTS objectives(
            chat INTEGER PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
            text TEXT NOT NULL CHECK(length(text) BETWEEN 1 AND 2000),
            paused INTEGER NOT NULL CHECK(paused IN (0,1)));
        CREATE TABLE IF NOT EXISTS message_objectives(
            message INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
            text TEXT NOT NULL)",
    )?;
    if !setup
        .prepare("SELECT * FROM followups")?
        .column_names()
        .any(|s| s == "objective")
    {
        setup.execute_batch("ALTER TABLE followups ADD COLUMN objective TEXT")?;
    }
    setup.execute_batch(include_str!("comparisons.sql"))?;
    setup.execute_batch(
        "CREATE TABLE IF NOT EXISTS phone_access(
             id INTEGER PRIMARY KEY CHECK(id=1),
             enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
             port INTEGER NOT NULL CHECK(port BETWEEN 8443 AND 8445)
         );
         INSERT OR IGNORE INTO phone_access VALUES(1,0,8443);
         CREATE TABLE IF NOT EXISTS mcp_servers(name TEXT PRIMARY KEY, config TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS project_mcp(
             project INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
             name TEXT NOT NULL REFERENCES mcp_servers(name) ON DELETE CASCADE,
             enabled INTEGER NOT NULL, PRIMARY KEY(project,name)
         );
         CREATE TABLE IF NOT EXISTS disabled_skills(name TEXT PRIMARY KEY);
         CREATE TABLE IF NOT EXISTS project_skills(
             project INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
             name TEXT NOT NULL,
             enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
             PRIMARY KEY(project,name)
         );",
    )?;
    setup.execute_batch(include_str!("pairing.sql"))?;
    if !setup
        .prepare("SELECT * FROM device_grants")?
        .column_names()
        .any(|name| name == "manageable")
    {
        setup.execute_batch("ALTER TABLE device_grants ADD COLUMN manageable INTEGER NOT NULL DEFAULT 0 CHECK(manageable IN (0,1) AND manageable<=readable)")?;
    }
    setup.execute_batch(include_str!("management.sql"))?;
    setup.execute_batch(
        "CREATE TABLE IF NOT EXISTS chat_activity(
            chat INTEGER PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
            first_request TEXT UNIQUE,
            seen INTEGER NOT NULL DEFAULT 0
        );
        INSERT OR IGNORE INTO chat_activity(chat,seen)
        SELECT chat,max(id) FROM messages GROUP BY chat",
    )?;
    setup.execute_batch(include_str!("desk.sql"))?;
    setup.execute_batch(include_str!("idle.sql"))?;
    if !setup
        .prepare("SELECT * FROM agent_usage")?
        .column_names()
        .any(|c| c == "writes")
    {
        setup.execute_batch(
            "ALTER TABLE agent_usage ADD COLUMN writes INTEGER;
        ALTER TABLE agent_usage ADD COLUMN hour INTEGER;
        ALTER TABLE agent_usage ADD COLUMN conversation INTEGER;
        UPDATE agent_usage SET conversation=(SELECT chat FROM messages WHERE id=message);",
        )?;
    }
    setup.execute_batch(include_str!("history.sql"))?;
    setup.pragma_update(None, "user_version", SCHEMA)?;
    Ok(())
}

pub async fn workspace(
    State((pool, terminals)): State<(Pool, crate::terminal::Pool)>,
    Json(request): Json<Request>,
) -> Result<Json<Snapshot>> {
    tokio::task::spawn_blocking(move || {
        let dir = folders::data_dir()?;
        let mut db = connection(&dir)?;
        let changes_project = matches!(
            request.action,
            Action::MoveChat { .. }
                | Action::ArchiveProject { value: true }
                | Action::RemoveProject
                | Action::Edit { .. }
        );
        let closing_folder: Option<String> = if (request.project == Some(GROUP)
            && matches!(request.action, Action::MoveChat { .. }))
            || matches!(
                request.action,
                Action::RemoveChat | Action::ArchiveChat { value: true }
            ) {
            db.query_row(
                "SELECT folder FROM checkouts WHERE chat=?",
                [request.chat],
                |r| r.get(0),
            )
            .optional()?
        } else {
            None
        };
        let cleanup =
            if request.project == Some(GROUP) && matches!(request.action, Action::RemoveChat) {
                closing_folder
                    .as_deref()
                    .and_then(|folder| standalone::check(&db, folder).ok())
            } else {
                None
            };
        let invalidate = matches!(
            request.action,
            Action::MoveChat { .. }
                | Action::ArchiveProject { .. }
                | Action::RemoveProject
                | Action::Edit { .. }
                | Action::RemoveChat
                | Action::ArchiveChat { .. }
        );
        let snapshot = if matches!(request.action, Action::Recall { rewind: true, .. }) {
            pool.rewind(request.chat.ok_or(Error::Invalid)?, || {
                run(&mut db, &dir, request)
            })?
        } else if changes_project || closing_folder.is_some() {
            terminals.while_closed(
                request.project.unwrap_or_default(),
                closing_folder.as_deref(),
                || run(&mut db, &dir, request),
            )?
        } else {
            run(&mut db, &dir, request)?
        };
        if let Some(path) = cleanup {
            let _ = fs::remove_dir(path);
        }
        if invalidate {
            pool.prune(&db);
        }
        Ok(Json(snapshot))
    })
    .await
    .map_err(|_| Error::Storage)?
}

pub async fn browse(Json(path): Json<String>) -> Result<Json<folders::Listing>> {
    tokio::task::spawn_blocking(move || folders::browse(&path).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn activity_tracks_the_latest_message_and_agent_updates() {
        let mut db = Connection::open_in_memory().unwrap();
        migrate(&mut db).unwrap();
        db.execute_batch(
            "INSERT INTO projects(name,folder,shared) VALUES('Project','.',0);
             INSERT INTO chats(project,title) VALUES(1,'Active'),(1,'Empty');
             INSERT INTO messages(chat,body,created) VALUES(1,'First',11),(1,'Reply',12);
             INSERT INTO agent_replies(message,status,updated) VALUES(2,'complete',17);",
        )
        .unwrap();
        let data = snapshot(
            &db,
            &Request {
                revision: None,
                project: None,
                chat: None,
                action: Action::Load,
            },
        )
        .unwrap();
        assert_eq!((data.chats[0].activity, data.chats[0].latest), (0, 0));
        assert_eq!((data.chats[1].activity, data.chats[1].latest), (17, 2));
    }

    #[test]
    fn schedules_join_an_existing_store_and_leave_with_their_target() {
        let mut db = Connection::open_in_memory().unwrap();
        migrate(&mut db).unwrap();
        db.execute_batch(
            "DROP TABLE schedule_runs; DROP TABLE schedules; PRAGMA user_version=16;
             INSERT INTO moves(vault,path,target) VALUES('.','a','b');
             INSERT INTO projects(name,folder,shared) VALUES('Project','.',0);
             INSERT INTO chats(project,title) VALUES(1,'Kept'),(1,'Target');",
        )
        .unwrap();
        migrate(&mut db).unwrap();
        db.execute_batch(
            "INSERT INTO schedules(project,chat,name,body,provider,access,days,time,enabled)
             VALUES(1,2,'A','a','','',1,'',1),(1,NULL,'B','b','','',1,'',1);
             INSERT INTO schedule_runs(schedule,chat,status) VALUES(1,2,'sent'),(2,2,'sent');
             DELETE FROM chats WHERE id=2;",
        )
        .unwrap();
        db.execute_batch("DROP TABLE organization; PRAGMA user_version=18;")
            .unwrap();
        migrate(&mut db).unwrap();
        assert!(db.table_exists(None, "organization").unwrap());
        let counts: (i64, i64, i64) = db
            .query_row(
                "SELECT (SELECT count(*) FROM moves),(SELECT count(*) FROM schedules),
                 (SELECT count(*) FROM schedule_runs WHERE chat IS NULL)",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(counts, (1, 1, 1));
    }

    #[test]
    fn drafts_and_followups_migrate_with_existing_chats_and_follow_their_lifetime() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch(include_str!("agent.sql")).unwrap();
        db.execute_batch(
            "PRAGMA user_version=7;
             INSERT INTO projects(name,folder,shared) VALUES('Project','.',0);
             INSERT INTO chats(project,title) VALUES(1,'Existing');",
        )
        .unwrap();
        migrate(&mut db).unwrap();
        db.execute_batch(
            "INSERT INTO drafts(chat,folder,version,body,files) VALUES(1,'.',1,'note','[]');
             INSERT INTO followups(chat,folder,batch,provider,access,body,files,file_count,position)
             VALUES(1,'.',3,'acp','ask','later','[]',0,1);
             DELETE FROM chats WHERE id=1;",
        )
        .unwrap();
        let remaining: i64 = db
            .query_row(
                "SELECT (SELECT count(*) FROM drafts)+(SELECT count(*) FROM followups)",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(remaining, 0);
    }

    #[test]
    fn migration_does_not_upgrade_existing_invitations_or_sessions() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch(
            "PRAGMA user_version=3;
             CREATE TABLE device_grants (id TEXT PRIMARY KEY, pending INTEGER NOT NULL);
             INSERT INTO device_grants VALUES('pending',1),('session',0);",
        )
        .unwrap();
        migrate(&mut db).unwrap();
        migrate(&mut db).unwrap();
        let restricted: i64 = db
            .query_row(
                "SELECT count(*) FROM device_grants WHERE readable=0",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(restricted, 2);
    }

    #[test]
    fn migration_retains_local_history_and_recovers_an_abandoned_run() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch(
            "PRAGMA user_version=1;
            INSERT INTO projects(name,folder,shared) VALUES('A','.',0);
            INSERT INTO chats(project,title) VALUES(1,'Chat');
            INSERT INTO messages(chat,body) VALUES(1,'Existing');",
        )
        .unwrap();
        migrate(&mut db).unwrap();
        migrate(&mut db).unwrap();
        db.execute_batch(
            "INSERT INTO messages(chat,body) VALUES(1,'Unfinished');
            INSERT INTO agent_replies(message,status,updated) VALUES(2,'running',unixepoch()-60);",
        )
        .unwrap();
        let data = snapshot(
            &db,
            &Request {
                revision: None,
                chat: Some(1),
                project: Some(1),
                action: Action::Load,
            },
        )
        .unwrap();
        assert_eq!(data.messages[0].body, "Existing");
        assert_eq!(data.messages[0].status, None);
        assert_eq!(data.messages[1].status.as_deref(), Some("interrupted"));
        assert_eq!(data.messages[1].seconds, None);
        db.execute_batch(
            "UPDATE agent_replies SET status='cancelled',updated=(SELECT created+75 FROM messages WHERE id=2)",
        )
        .unwrap();
        let data = snapshot(
            &db,
            &Request {
                revision: None,
                chat: Some(1),
                project: Some(1),
                action: Action::Load,
            },
        )
        .unwrap();
        assert_eq!(data.messages[1].seconds, Some(75));
        ensure_idle(&db, 1, Some(1)).unwrap();
    }

    #[test]
    fn usage_upgrade_preserves_existing_counts_and_unknown_fields() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch(include_str!("usage.sql")).unwrap();
        db.execute_batch(
            "PRAGMA user_version=9;
            INSERT INTO agent_usage(provider,input,cached,output) VALUES('codex',10,2,4);",
        )
        .unwrap();
        migrate(&mut db).unwrap();
        migrate(&mut db).unwrap();
        let count: i64 = db.query_row(
            "SELECT input + output FROM agent_usage WHERE reasoning IS NULL AND cost_usd IS NULL",
            [], |r| r.get(0)).unwrap();
        assert_eq!(count, 14);
    }

    #[test]
    fn every_recent_version_can_be_upgraded() {
        for previous in 25..SCHEMA {
            let mut db = Connection::open_in_memory().unwrap();
            migrate(&mut db).unwrap();
            db.execute_batch(&format!("PRAGMA user_version={previous}"))
                .unwrap();
            assert_eq!(migrate(&mut db), Ok(()), "from version {previous}");
            assert_eq!(version(&db), Ok(SCHEMA));
        }
    }

    #[test]
    fn migration_keeps_previous_turns_and_cascades_checkpoint_deletion() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("schema.sql")).unwrap();
        db.execute_batch(include_str!("agent.sql")).unwrap();
        db.execute_batch(
            "PRAGMA user_version=8;
             INSERT INTO projects(name,folder,shared) VALUES('Project','.',0);
             INSERT INTO chats(project,title) VALUES(1,'Existing');
             INSERT INTO messages(chat,body) VALUES(1,'Earlier reply');",
        )
        .unwrap();
        migrate(&mut db).unwrap();
        db.execute_batch(
            "INSERT INTO checkpoints(message,folder,state) VALUES(1,'.','ready');
             INSERT INTO file_changes(message,path,original,result,executable) VALUES(1,'file','a','b',0);
             DELETE FROM chats WHERE id=1;",
        ).unwrap();
        let remaining: i64 = db
            .query_row(
                "SELECT (SELECT count(*) FROM checkpoints)+(SELECT count(*) FROM file_changes)",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(remaining, 0);
    }
}

#[test]
fn profile_upgrade_rolls_back_and_reopens() {
    let mut db = Connection::open_in_memory().unwrap();
    migrate(&mut db).unwrap();
    db.execute_batch("ALTER TABLE followups DROP COLUMN profile; ALTER TABLE schedules DROP COLUMN profile;
 INSERT INTO projects(name,folder,shared) VALUES('A','.',1),('B','.',1);
 INSERT INTO chats(project,title) VALUES(1,'old');
 INSERT INTO followups(chat,folder,batch,provider,access,body,files,file_count,position) VALUES(1,'.',3,'acp','ask','later','[]',0,1);
 INSERT INTO schedules(project,name,body,provider,access,days,time,enabled) VALUES(1,'a','body',json_quote('codex'),'ask',1,'',1);
 CREATE TRIGGER fail BEFORE UPDATE ON schedules BEGIN SELECT RAISE(ABORT,'test'); END;
 PRAGMA user_version=20").unwrap();
    assert!(migrate(&mut db).is_err());
    assert_eq!(version(&db).unwrap(), 20);
    db.execute_batch("DROP TRIGGER fail").unwrap();
    migrate(&mut db).unwrap();
    migrate(&mut db).unwrap();
    assert_eq!(
        db.query_row(
            "SELECT f.profile||s.profile||f.body FROM followups f,schedules s",
            [],
            |r| r.get::<_, String>(0)
        )
        .unwrap(),
        "acpcodexlater"
    );
}

#[test]
fn followup_plan_upgrade_preserves_existing_normal_entries() {
    let mut db = Connection::open_in_memory().unwrap();
    migrate(&mut db).unwrap();
    db.execute_batch(
        "ALTER TABLE followups DROP COLUMN plan;
         INSERT INTO projects(name,folder,shared) VALUES('A','.',1);
         INSERT INTO chats(project,title) VALUES(1,'old');
         INSERT INTO followups(chat,folder,batch,provider,model,access,body,files,file_count,profile,position)
         VALUES(1,'.',-1,'codex','small','\"ask\"','later','[]',0,'codex',1);
         PRAGMA user_version=22;",
    )
    .unwrap();
    migrate(&mut db).unwrap();
    migrate(&mut db).unwrap();
    assert_eq!(version(&db).unwrap(), SCHEMA);
    let row: (String, Option<String>, String, bool) = db
        .query_row("SELECT body,model,access,plan FROM followups", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .unwrap();
    assert_eq!(
        row,
        (
            "later".into(),
            Some("small".into()),
            "\"ask\"".into(),
            false
        )
    );
    assert!(db.execute("UPDATE followups SET plan=2", []).is_err());
}
