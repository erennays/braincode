use super::{
    Connection, Duration, Error, Instant, Json, Pool, Result, State, TransactionBehavior, folders,
    params, workspace,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use tokio::sync::watch;

#[derive(Default)]
pub(super) struct Idle {
    windows: HashMap<String, (Option<Instant>, Vec<i64>)>,
    enabled: Option<watch::Sender<bool>>,
    pub(super) revision: i64,
}

impl Idle {
    // Browsers can freeze hidden pages indefinitely. Those windows report again on show or pagehide.
    pub(super) fn report(&mut self, key: String, chats: Vec<i64>, hidden: bool) {
        self.windows
            .retain(|_, (seen, _)| seen.is_none_or(|at| at.elapsed() < Duration::from_secs(300)));
        if chats.is_empty() {
            self.windows.remove(&key);
        } else {
            self.windows
                .insert(key, ((!hidden).then(Instant::now), chats));
        }
    }
}

fn active(phase: &str, renewing: bool, control: &super::Control) -> bool {
    matches!(phase, "running" | "connecting")
        || renewing
        || control.needs_input()
        || control.needs_approval()
}

impl Pool {
    pub(crate) fn reader_open(&self, chat: i64) {
        if let Ok(mut state) = self.0.lock() {
            state
                .idle
                .report(format!("reader:{chat}"), vec![chat], false);
        }
    }

    fn protected(&self) -> Result<Protected> {
        let state = self.0.lock().map_err(|_| Error::Agent)?;
        let mut busy = state.launching.clone();
        for (&chat, s) in &state.sessions {
            if active(s.status.phase, s.status.renewing, &s.control) {
                busy.insert(chat);
            }
        }
        let open = state
            .idle
            .windows
            .values()
            .filter(|(seen, _)| seen.is_none_or(|at| at.elapsed() < Duration::from_secs(300)))
            .flat_map(|(_, chats)| chats.iter().copied())
            .collect();
        Ok(Protected { busy, open })
    }
}

#[derive(Default)]
struct Protected {
    busy: HashSet<i64>,
    open: HashSet<i64>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Load,
    Preview {
        days: u8,
    },
    Save {
        days: u8,
        previous: u8,
    },
    #[serde(skip)]
    Sweep,
}

#[derive(Serialize)]
pub struct Report {
    days: u8,
    count: usize,
    #[serde(skip)]
    revision: i64,
}

fn policy(db: &Connection) -> Result<u8> {
    Ok(db.query_row("SELECT days FROM idle_policy", [], |r| r.get(0))?)
}

fn evaluate(db: &mut Connection, action: Action, protected: Protected) -> Result<Report> {
    let writing = matches!(action, Action::Save { .. } | Action::Sweep);
    let tx = db.transaction_with_behavior(if writing {
        TransactionBehavior::Immediate
    } else {
        TransactionBehavior::Deferred
    })?;
    let saved = policy(&tx)?;
    let days = match action {
        Action::Load => {
            return Ok(Report {
                days: saved,
                count: 0,
                revision: 0,
            });
        }
        Action::Preview { days } if (1..=90).contains(&days) => days,
        Action::Save { days, previous } if days <= 90 => {
            if previous != saved {
                return Err(Error::Stale);
            }
            tx.execute("UPDATE idle_policy SET days=?", [days])?;
            days
        }
        Action::Sweep => saved,
        _ => return Err(Error::Invalid),
    };
    let mut count = 0;
    if days > 0 {
        let mut query = tx.prepare(
            "SELECT c.id,c.parent,coalesce(m.id,0) FROM chats c JOIN projects p ON p.id=c.project
             LEFT JOIN organization o ON o.chat=c.id
             LEFT JOIN idle_since i ON i.chat=c.id
             LEFT JOIN messages m ON m.id=(SELECT max(id) FROM messages WHERE chat=c.id)
             WHERE c.archived=0 AND p.archived=0 AND coalesce(o.pinned,0)=0 AND coalesce(o.exempt,0)=0
             AND max(coalesce(i.since,0),coalesce(m.created,0))<=unixepoch()-?1*86400
             AND NOT EXISTS(SELECT 1 FROM messages x JOIN agent_replies a ON a.message=x.id
                 WHERE x.chat=c.id AND (a.updated>unixepoch()-?1*86400 OR a.status='running'))
             AND NOT EXISTS(SELECT 1 FROM messages x JOIN agent_replies a ON a.message=x.id
                 WHERE x.chat=c.parent AND a.status='running')
             AND NOT EXISTS(SELECT 1 FROM shelf h WHERE h.chat=c.id AND h.latest=coalesce(m.id,0)
                 AND (h.kind='settled' OR h.until>unixepoch()))
             AND NOT EXISTS(SELECT 1 FROM drafts d WHERE d.chat=c.id AND (d.body!='' OR d.files!='[]'))
             AND NOT EXISTS(SELECT 1 FROM followups f WHERE f.chat=c.id)
             AND NOT EXISTS(SELECT 1 FROM schedules s WHERE s.chat=c.id)
             AND NOT EXISTS(SELECT 1 FROM schedule_runs r WHERE r.chat=c.id AND r.status IN ('starting','running'))")?;
        let rows = query.query_map([days], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Option<i64>>(1)?,
                r.get::<_, i64>(2)?,
            ))
        })?;
        let mut candidates = Vec::new();
        for row in rows {
            let (id, parent, latest) = row?;
            if !protected.open.contains(&id)
                && !protected.busy.contains(&id)
                && !parent.is_some_and(|p| protected.busy.contains(&p))
            {
                candidates.push((id, latest));
            }
        }
        count = candidates.len();
        if writing {
            let mut mark = tx.prepare(
                "INSERT INTO chat_activity(chat,seen) VALUES(?1,?2)
                ON CONFLICT(chat) DO UPDATE SET seen=max(seen,?2)",
            )?;
            let mut settle = tx.prepare(
                "INSERT OR REPLACE INTO shelf(chat,kind,latest,until) VALUES(?,'settled',?,NULL)",
            )?;
            for (id, latest) in candidates {
                mark.execute(params![id, latest])?;
                settle.execute(params![id, latest])?;
            }
        }
    }
    let revision = if writing && count > 0 {
        tx.query_row(
            "UPDATE settings SET revision=revision+1 RETURNING revision",
            [],
            |r| r.get(0),
        )?
    } else {
        0
    };
    tx.commit()?;
    Ok(Report {
        days,
        count,
        revision,
    })
}

fn run(pool: &Pool, action: Action) -> Result<Report> {
    let mut db = workspace::connection(&folders::data_dir()?)?;
    let save = matches!(action, Action::Save { .. });
    let report = evaluate(&mut db, action, pool.protected()?)?;
    let mut state = pool.0.lock().map_err(|_| Error::Agent)?;
    state.idle.revision = state.idle.revision.max(report.revision);
    if save && let Some(enabled) = &state.idle.enabled {
        enabled.send_replace(report.days != 0);
    }
    Ok(report)
}

pub async fn handle(State(pool): State<Pool>, Json(action): Json<Action>) -> Result<Json<Report>> {
    tokio::task::spawn_blocking(move || run(&pool, action).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}

pub async fn start(pool: &Pool) {
    let active = tokio::task::spawn_blocking(|| {
        let dir = folders::data_dir()?;
        if !dir.join("workspace.sqlite3").is_file() {
            return Ok(0);
        }
        policy(&workspace::current_connection(&dir)?)
    })
    .await
    .is_ok_and(|days| days.is_ok_and(|d| d > 0));
    let (sender, mut enabled) = watch::channel(active);
    let Ok(mut state) = pool.0.lock() else { return };
    state.idle.enabled = Some(sender);
    let weak = std::sync::Arc::downgrade(&pool.0);
    tokio::spawn(async move {
        // Let restored windows report their open panes before the first pass.
        let mut delay = Duration::from_secs(30);
        loop {
            if *enabled.borrow_and_update() {
                tokio::select! {
                    _ = tokio::time::sleep(delay) => {
                        let Some(inner) = weak.upgrade() else { break };
                        let _ = tokio::task::spawn_blocking(move || run(&Pool(inner),Action::Sweep)).await;
                    }
                    result = enabled.changed() => if result.is_err() { break },
                }
            } else if enabled.changed().await.is_err() {
                break;
            }
            delay = Duration::from_secs(1800);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::activity::{Approval, Control};
    use serde_json::json;

    #[test]
    fn pending_questions_and_approvals_protect_even_between_turns() {
        let question = Control::default();
        assert!(!active("ready", false, &question));
        assert!(active("running", false, &question));
        assert!(active("connecting", false, &question));
        assert!(question.question(json!({"id":1}), &json!([{"id":"x","question":"Continue?"}])));
        assert!(active("ready", false, &question));

        let approval = Control::default();
        assert!(approval.ask(Approval {
            id: 0,
            kind: "command",
            title: "Test".into(),
            detail: String::new(),
            reason: None,
            repeats: false,
            token: json!(1)
        }));
        assert!(active("ready", false, &approval));
    }

    #[test]
    fn periodic_sweep_reads_the_saved_policy_and_skips_live_parents() {
        let mut db = Connection::open_in_memory().unwrap();
        workspace::migrate_for(&mut db, false).unwrap();
        db.execute_batch("INSERT INTO projects(name,folder,shared) VALUES('Project','.',0);
            INSERT INTO chats(project,title,parent) VALUES(1,'Parent',NULL),(1,'Child',1),(1,'Idle',NULL);
            UPDATE idle_since SET since=1;").unwrap();
        assert_eq!(
            evaluate(&mut db, Action::Sweep, Protected::default())
                .unwrap()
                .count,
            0
        );
        db.execute("UPDATE idle_policy SET days=3", []).unwrap();
        let live = Protected {
            busy: HashSet::from([1]),
            ..Default::default()
        };
        assert_eq!(evaluate(&mut db, Action::Sweep, live).unwrap().count, 1);
        assert_eq!(
            db.query_row("SELECT chat FROM shelf", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            3
        );
        assert_eq!(
            evaluate(&mut db, Action::Sweep, Protected::default())
                .unwrap()
                .count,
            2
        );
        assert_eq!(
            evaluate(&mut db, Action::Sweep, Protected::default())
                .unwrap()
                .count,
            0
        );
    }
}
