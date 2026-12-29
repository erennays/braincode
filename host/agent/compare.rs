use super::{Access, Pool, Provider, Task};
use crate::{
    folders, git,
    guard::Guard,
    profiles, usage,
    workspace::{self, Error, Result},
    worktree,
};
use axum::{Json, extract::State};
use rusqlite::{Connection, TransactionBehavior, params};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{path::PathBuf, thread};

#[derive(Deserialize)]
pub(crate) struct Request {
    project: i64,
    chat: i64,
    #[serde(flatten)]
    action: Action,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Action {
    Options,
    Eligible,
    Clean {
        child: i64,
        comparison: String,
        confirm: bool,
    },
    Result {
        child: i64,
        message: i64,
    },
    Launch {
        revision: i64,
        version: i64,
        base: String,
        access: Access,
        rows: Vec<Row>,
    },
}

#[derive(Deserialize)]
struct Row {
    provider: Provider,
    profile: String,
    model: String,
    effort: Option<String>,
}

fn roots(db: &Connection, project: i64, chat: i64) -> Result<(PathBuf, PathBuf)> {
    let folder = folders::resolve(&workspace::effective_folder(db, project, Some(chat))?)?;
    let root = folders::resolve(&workspace::effective_folder(db, project, None)?)?;
    if !db.query_row("SELECT parent IS NULL FROM chats WHERE id=?", [chat], |r| {
        r.get::<_, bool>(0)
    })? || Guard::find(db, &root)?.is_some()
        || Guard::find(db, &folder)?.is_some()
    {
        return Err(Error::Forbidden);
    }
    Ok((root, folder))
}

fn run(pool: Pool, terminals: crate::terminal::Pool, request: Request) -> Result<Value> {
    let Request {
        project,
        chat,
        action,
    } = request;
    let mut db = workspace::connection(&folders::data_dir()?)?;
    if let Action::Clean {
        child,
        comparison,
        confirm,
    } = action
    {
        if !confirm {
            return Err(Error::Invalid);
        }
        return clean(
            &mut db,
            &pool,
            &terminals,
            project,
            chat,
            child,
            &comparison,
        );
    }
    if matches!(action, Action::Eligible) {
        let (root, _) = roots(&db, project, chat)?;
        return Ok(json!(!worktree::options(&root)?.branches.is_empty()));
    }
    if let Action::Result { child, message } = action {
        let (body, ask, path, oid): (String, bool, String, String) = db.query_row(
            "SELECT m.body,g.ask,w.folder,w.base FROM comparison_runs r
             JOIN comparisons g ON g.id=r.comparison JOIN chats c ON c.id=r.chat
             JOIN checkouts w ON w.chat=c.id JOIN messages m ON m.id=r.message AND m.chat=c.id
             JOIN agent_replies a ON a.message=m.id
             WHERE c.project=? AND g.parent=? AND c.parent=g.parent AND r.chat=? AND r.message=?
             AND (a.status!='running' OR a.updated<unixepoch()-30)",
            params![project, chat, child, message],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )?;
        let changed = if ask {
            changed_files(&path, &oid).ok()
        } else {
            None
        };
        return Ok(json!({"body":body,"changed":changed}));
    }
    let Action::Launch {
        revision,
        version,
        base,
        access,
        rows,
    } = action
    else {
        let (root, folder) = roots(&db, project, chat)?;
        let options = worktree::options(&root)?;
        let current = if folder == root {
            options.current
        } else {
            worktree::options(&folder)?.current
        };
        let dirty = |path: &std::path::Path| {
            !git::run(path, &["status", "--porcelain"]).is_ok_and(|s| s.is_empty())
        };
        return Ok(
            json!({"branches":options.branches,"current":current,"dirty":dirty(&root)||(root!=folder && dirty(&folder))}),
        );
    };
    let _lease = crate::maintenance::work(&db)?;
    let mut state = pool.0.lock().map_err(|_| Error::Agent)?;
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if tx.execute(
        "UPDATE settings SET revision=revision+1 WHERE revision=?",
        [revision],
    )? != 1
    {
        return Err(Error::Stale);
    }
    let (root, folder) = roots(&tx, project, chat)?;
    let (body, empty_files): (String, bool) = tx.query_row(
        "SELECT body,files='[]' FROM drafts WHERE chat=? AND version=? AND folder=?",
        params![chat, version, folders::printable(&folder)?],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if !empty_files
        || body.trim().is_empty()
        || body.chars().count() > 120_000
        || !(2..=3).contains(&rows.len())
        || access == Access::Edit
    {
        return Err(Error::Invalid);
    }
    let occupied = state
        .sessions
        .iter()
        .filter(|(id, s)| s.status.phase != "offline" && !state.launching.contains(id))
        .count();
    if occupied + state.launching.len() + rows.len() > 16 {
        return Err(Error::Running);
    }
    for row in &rows {
        let valid = |s: &str| {
            !s.is_empty()
                && s.len() <= 256
                && !s.starts_with('-')
                && s.trim() == s
                && !s.chars().any(char::is_control)
        };
        if !valid(&row.model) || row.effort.as_deref().is_some_and(|s| !valid(s)) {
            return Err(Error::Invalid);
        }
        profiles::check(&tx, project, row.provider, &row.profile)?;
        let path = profiles::path(&tx, &row.profile)?;
        match row.provider {
            Provider::Codex => crate::codex::command(path.as_deref()),
            Provider::Claude => crate::claude::command(path.as_deref()),
            _ => return Err(Error::Invalid),
        }
        .map_err(|_| Error::ProfileUnavailable)?;
        if let Some(models) = state.catalogs.get(&(project, row.profile.clone())) {
            let model = models
                .choices
                .iter()
                .find(|m| m.id == row.model)
                .ok_or(Error::ModelUnavailable)?;
            if row
                .effort
                .as_ref()
                .is_some_and(|e| !model.efforts.contains(e))
            {
                return Err(Error::Invalid);
            }
        }
        if usage::exhausted(
            &tx,
            &profiles::quota_key(row.provider.name(), path.as_deref()),
            Some(&row.model),
        )? {
            return Err(Error::Quota);
        }
    }
    let options = worktree::options(&root)?;
    if !options.branches.contains(&base) {
        return Err(Error::Worktree);
    }
    let oid = worktree::base_commit(&root, &base)?;
    let id = format!("{:016x}", getrandom::u64().map_err(|_| Error::Storage)?);
    tx.execute(
        "INSERT INTO comparisons(id,parent,title,ask) VALUES(?,?,?,?)",
        params![
            id,
            chat,
            body.trim().chars().take(80).collect::<String>(),
            access == Access::Ask
        ],
    )?;
    let mut jobs = vec![];
    for (i, row) in rows.into_iter().enumerate() {
        let branch = format!("compare/{id}-{}", i + 1);
        let path =
            worktree::create_at(&root, &options, &branch, &oid).map_err(|_| Error::Worktree)?;
        tx.execute(
            "INSERT INTO chats(project,title,parent,profile) VALUES(?,?,?,?)",
            params![
                project,
                format!("{} · {}", row.provider.name(), row.model),
                chat,
                row.profile
            ],
        )?;
        let child = tx.last_insert_rowid();
        tx.execute(
            "INSERT INTO checkouts(chat,folder,base,branch) VALUES(?,?,?,?)",
            params![child, path, oid, branch],
        )?;
        tx.execute(
            "INSERT INTO drafts(chat,folder,version,body,files) VALUES(?,?,1,?,'[]')",
            params![child, path, body],
        )?;
        tx.execute(
            "INSERT INTO comparison_runs(chat,comparison,model,effort) VALUES(?,?,?,?)",
            params![child, id, row.model, row.effort],
        )?;
        jobs.push((child, row));
    }
    tx.execute(
        "UPDATE drafts SET body='',version=version+1 WHERE chat=?",
        [chat],
    )?;
    tx.commit()?;
    state.launching.extend(jobs.iter().map(|(child, _)| child));
    drop(state);
    for (child, row) in jobs {
        let pool = pool.clone();
        let body = body.clone();
        thread::spawn(move || {
            let result = pool.launch(&Task {
                run: None,
                project,
                chat: child,
                profile: &row.profile,
                provider: row.provider,
                model: Some(&row.model),
                effort: row.effort.as_deref(),
                access,
                body: &body,
            });
            if let Ok(mut state) = pool.0.lock() {
                if let Err(reason) = result
                    && let Ok(db) = folders::data_dir().and_then(|dir| workspace::connection(&dir))
                {
                    let reason = if state.launching.contains(&child) {
                        reason
                    } else {
                        "cancelled"
                    };
                    let _ = db.execute(
                        "UPDATE comparison_runs SET error=?,ended=unixepoch() WHERE chat=? AND message IS NULL",
                        params![reason, child],
                    );
                }
                state.launching.remove(&child);
            }
        });
    }
    Ok(json!(id))
}

pub(crate) async fn handle(
    State((pool, terminals)): State<(Pool, crate::terminal::Pool)>,
    Json(request): Json<Request>,
) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || run(pool, terminals, request).map(Json))
        .await
        .map_err(|_| Error::Agent)?
}

fn changed_files(path: &str, oid: &str) -> Result<usize> {
    let root = folders::resolve(path)?;
    let tracked = git::run(&root, &["diff", "--name-only", "-z", oid, "--"])?;
    let new = git::run(&root, &["ls-files", "--others", "--exclude-standard", "-z"])?;
    Ok(tracked
        .split_terminator('\0')
        .chain(new.split_terminator('\0'))
        .collect::<std::collections::HashSet<_>>()
        .len())
}

fn clean(
    db: &mut Connection,
    pool: &Pool,
    terminals: &crate::terminal::Pool,
    project: i64,
    chat: i64,
    child: i64,
    comparison: &str,
) -> Result<Value> {
    let _lease = crate::maintenance::work(db)?;
    let folder = workspace::effective_folder(db, project, Some(child))?;
    terminals.while_closed(project, Some(&folder), || {
        let mut state = pool.0.lock().map_err(|_| Error::Agent)?;
        if state.launching.contains(&child)
            || state
                .sessions
                .values()
                .any(|s| s.folder == folder && matches!(s.status.phase, "connecting" | "running"))
        {
            return Err(Error::Running);
        }
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let (root, _) = roots(&tx, project, chat)?;
        let (base, branch): (String, String) = tx.query_row(
            "SELECT w.base,w.branch FROM comparison_runs r JOIN comparisons g ON g.id=r.comparison
             JOIN chats c ON c.id=r.chat JOIN checkouts w ON w.chat=c.id
             WHERE c.project=? AND g.parent=? AND c.parent=g.parent AND c.id=?
             AND g.id=? AND w.folder=? AND r.cleaned=0",
            params![project, chat, child, comparison, folder],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        workspace::ensure_idle(&tx, project, Some(child))?;
        if !branch.starts_with(&format!("compare/{comparison}-"))
            || !worktree::exclusive(&tx, project, child, &folder)?
        {
            return Err(Error::Worktree);
        }
        let path = folders::resolve(&folder)?;
        if folders::printable(&path)? != folder || Guard::find(&tx, &path)?.is_some() {
            return Err(Error::Worktree);
        }
        let removed = worktree::remove_comparison(&root, &path, &branch, &base, || {
            state.sessions.remove(&child);
        })?;
        tx.execute("UPDATE comparison_runs SET cleaned=1 WHERE chat=?", [child])?;
        tx.execute("UPDATE settings SET revision=revision+1", [])?;
        tx.commit()?;
        Ok(json!({"branchRemoved":removed}))
    })
}
