//! A kernel lock covers the intervals before a reply exists and between queued turns.
//! Each host opens its own handle. Process death releases all outstanding leases.
use crate::{
    folders,
    workspace::{self, Error, Result},
};
use sha2::{Digest, Sha256};
use std::{
    fs::{File, OpenOptions},
    path::{Path, PathBuf},
    sync::Arc,
};

fn gate(dir: &Path, exclusive: bool) -> Result<File> {
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("activity.lock"))
        .map_err(|_| Error::Storage)?;
    let locked = if exclusive {
        file.try_lock()
    } else {
        file.try_lock_shared()
    };
    locked.map_err(|e| match e {
        std::fs::TryLockError::WouldBlock => Error::Running,
        _ => Error::Storage,
    })?;
    Ok(file)
}

pub(crate) fn exclusive() -> Result<File> {
    gate(&folders::data_dir()?, true)
}

pub(crate) fn work(db: &rusqlite::Connection) -> Result<Arc<File>> {
    let dir = folders::data_dir()?;
    let lease = gate(&dir, false)?;
    if outcome(db)?.is_some_and(|r| matches!(r.state.as_str(), "pending" | "probing")) {
        return Err(Error::Running);
    }
    Ok(Arc::new(lease))
}

pub struct Installation {
    _lock: File,
    dir: PathBuf,
}

pub fn reserve() -> std::result::Result<Installation, &'static str> {
    let dir = folders::data_dir().map_err(|_| "storage")?;
    let lock = gate(&dir, true).map_err(install_error)?;
    let db = workspace::current_connection(&dir).map_err(install_error)?;
    idle(&db).map_err(install_error)?;
    Ok(Installation { _lock: lock, dir })
}

fn install_error(e: Error) -> &'static str {
    if e == Error::Running {
        "busy"
    } else {
        "storage"
    }
}

fn idle(db: &rusqlite::Connection) -> Result<()> {
    if outcome(db)?.is_some_and(|r| matches!(r.state.as_str(), "pending" | "probing")) {
        return Err(Error::Running);
    }
    let active: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_replies WHERE status='running' AND updated>=unixepoch()-30)
         OR EXISTS(SELECT 1 FROM schedule_runs WHERE status='starting' AND created>=unixepoch()-120)
         OR EXISTS(SELECT 1 FROM schedules WHERE next BETWEEN unixepoch()-? AND unixepoch())",
        [crate::schedule::GRACE], |r| r.get(0))?;
    if active { Err(Error::Running) } else { Ok(()) }
}

impl Installation {
    pub fn prepare(&self, target: &str) -> std::result::Result<(), &'static str> {
        stage(
            &self.dir,
            target,
            &std::env::current_exe().map_err(|_| "storage")?,
        )
        .map_err(install_error)
    }

    pub fn failed(&self) {
        if let Ok(mut db) = workspace::current_connection(&self.dir)
            && let Ok(tx) = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
            && crate::schedule::skip_due(&tx).is_ok()
            && tx
                .execute(
                    "UPDATE update_trial SET state='failed' WHERE state='pending'",
                    [],
                )
                .is_ok()
        {
            let _ = tx.commit();
        }
    }
}

fn fingerprint(path: &Path) -> Result<Vec<u8>> {
    let mut hash = Sha256::new();
    use std::io::Read;
    let mut file = File::open(path).map_err(|_| Error::Storage)?;
    let mut block = [0; 32768];
    loop {
        let n = file.read(&mut block).map_err(|_| Error::Storage)?;
        if n == 0 {
            break;
        }
        hash.update(&block[..n]);
    }
    Ok(hash.finalize().to_vec())
}

fn runtime_path(dir: &Path, copy: &str) -> Result<PathBuf> {
    if !copy.starts_with("workspace-v")
        || !copy.ends_with(".sqlite3")
        || !copy
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-.".contains(&b))
    {
        return Err(Error::Storage);
    }
    Ok(dir
        .join("backups")
        .join(format!("{copy}-desktop{}", std::env::consts::EXE_SUFFIX)))
}

fn stage(dir: &Path, target: &str, source: &Path) -> Result<()> {
    let mut db = workspace::current_connection(dir)?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    idle(&tx)?;
    let schema: i64 = tx.query_row("PRAGMA user_version", [], |r| r.get(0))?;
    let copy = workspace::backup(&dir.join("workspace.sqlite3"), schema)?;
    let path = runtime_path(dir, &copy)?;
    let mut options = OpenOptions::new();
    options.create_new(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o700);
    }
    let mut file = options.open(&path).map_err(|_| Error::BackupFailed)?;
    let mut input = File::open(source).map_err(|_| Error::BackupFailed)?;
    std::io::copy(&mut input, &mut file)
        .and_then(|_| file.sync_all())
        .map_err(|_| Error::BackupFailed)?;
    drop(file);
    let digest = fingerprint(source)?;
    if fingerprint(&path)? != digest {
        return Err(Error::BackupFailed);
    }
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS update_trial (
        id INTEGER PRIMARY KEY CHECK(id=1), previous TEXT NOT NULL, target TEXT NOT NULL,
        backup TEXT NOT NULL, state TEXT NOT NULL, digest BLOB NOT NULL, schema_version INTEGER NOT NULL)",
    )?;
    tx.execute(
        "INSERT OR REPLACE INTO update_trial VALUES(1,?,?,?,'pending',?,?)",
        (env!("CARGO_PKG_VERSION"), target, copy, digest, schema),
    )?;
    tx.commit()?;
    Ok(())
}

#[derive(serde::Serialize)]
pub(crate) struct Outcome {
    previous: String,
    target: String,
    state: String,
    backup: String,
}

fn outcome(db: &rusqlite::Connection) -> Result<Option<Outcome>> {
    use rusqlite::OptionalExtension;
    if !db.table_exists(None, "update_trial")? {
        return Ok(None);
    }
    Ok(db
        .query_row(
            "SELECT previous,target,state,backup FROM update_trial WHERE id=1",
            [],
            |r| {
                Ok(Outcome {
                    previous: r.get(0)?,
                    target: r.get(1)?,
                    state: r.get(2)?,
                    backup: r.get(3)?,
                })
            },
        )
        .optional()?)
}

pub(crate) fn report() -> Option<Outcome> {
    let path = folders::data_dir().ok()?.join("workspace.sqlite3");
    let db =
        rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
            .ok()?;
    outcome(&db).ok().flatten()
}

pub struct Trial {
    dir: PathBuf,
    _lock: File,
    interrupted: bool,
}

pub fn desktop_trial() -> std::io::Result<Option<Trial>> {
    let runtime = env!("CARGO_PKG_VERSION");
    if !report().is_some_and(|r| r.target == runtime && r.state != "verified") {
        return Ok(None);
    }
    folders::data_dir()
        .and_then(|dir| begin_trial(&dir, runtime))
        .map_err(|_| {
            std::io::Error::other(
                "Cannot start update trial. Close other BrainCode windows and retry.",
            )
        })
}

fn begin_trial(dir: &Path, runtime: &str) -> Result<Option<Trial>> {
    let lock = gate(dir, true)?;
    let db = workspace::open(dir)?;
    let Some(row) = outcome(&db)? else {
        return Ok(None);
    };
    if row.target != runtime || row.state == "verified" {
        return Ok(None);
    }
    let interrupted = row.state != "pending";
    if !interrupted {
        db.execute("UPDATE update_trial SET state='probing' WHERE id=1", [])?;
    }
    Ok(Some(Trial {
        dir: dir.into(),
        _lock: lock,
        interrupted,
    }))
}

impl Trial {
    pub fn interrupted(&self) -> bool {
        self.interrupted
    }

    pub fn restore(self) -> std::io::Result<()> {
        self.activate(Err(std::io::Error::other("Desktop startup interrupted")))
            .map(drop)
    }

    pub(crate) fn activate(self, readiness: std::io::Result<()>) -> std::io::Result<bool> {
        self.finish(readiness, |path| {
            std::process::Command::new(path).spawn().map(drop)
        })
        .map_err(|_| {
            std::io::Error::other(
                "Recovery failed. Preserve the data directory and reinstall the previous version.",
            )
        })
    }

    fn finish(
        self,
        readiness: std::io::Result<()>,
        launch: impl FnOnce(&Path) -> std::io::Result<()>,
    ) -> Result<bool> {
        let mut db = workspace::open(&self.dir)?;
        if let Err(error) = readiness {
            eprintln!("Update startup check failed: {error}");
        } else if !self.interrupted && workspace::migrate_for(&mut db, true).is_ok() {
            return Ok(true);
        }
        let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let (backup, digest, schema): (String, Vec<u8>, i64) = tx.query_row(
            "SELECT backup,digest,schema_version FROM update_trial WHERE id=1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let path = runtime_path(&self.dir, &backup)?;
        // Never replace a newer database with the pre-install snapshot.
        if tx.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? != schema
            || tx.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))? != "ok"
            || fingerprint(&path)? != digest
        {
            return Err(Error::UpgradeFailed);
        }
        crate::schedule::skip_due(&tx)?;
        tx.execute("UPDATE update_trial SET state='restored' WHERE id=1", [])?;
        tx.commit()?;
        drop(db);
        let dir = self.dir.clone();
        drop(self);
        if launch(&path).is_err() {
            if let Ok(db) = workspace::open(&dir) {
                let _ = db.execute(
                    "UPDATE update_trial SET state='blocked' WHERE state='restored' AND backup=?",
                    [backup],
                );
            }
            return Err(Error::UpgradeFailed);
        }
        Ok(false)
    }
}

pub(crate) fn check_runtime(db: &rusqlite::Connection) -> Result<()> {
    if outcome(db)?.is_some_and(|r| r.target == env!("CARGO_PKG_VERSION") && r.state != "verified")
    {
        return Err(Error::UpgradeFailed);
    }
    Ok(())
}

// Keep all trial writes, including schema changes, in one transaction. A crash or a
// failed probe rolls them back without replacing newer edits with a stale snapshot.
pub(crate) fn validate(db: &rusqlite::Connection) -> Result<()> {
    if db.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))? != "ok"
        || db.prepare("PRAGMA foreign_key_check")?.exists([])?
    {
        return Err(Error::UpgradeFailed);
    }
    db.query_row("SELECT revision FROM settings WHERE id=1", [], |r| {
        r.get::<_, i64>(0)
    })?;
    db.prepare("SELECT c.title,m.body,a.data,d.body,d.files,f.files,f.plan,r.status,s.next
        FROM chats c, messages m, attachments a, drafts d, followups f, agent_replies r, schedules s LIMIT 0")?;
    crate::schedule::skip_due(db)?;
    db.execute("UPDATE update_trial SET state='verified' WHERE id=1", [])?;
    Ok(())
}

// Only the sole owner of the activity lock can retire a lost process's work.
// Never re-create a provider request or consume an unsent follow-up here.
pub(crate) fn recover(dir: &Path) -> Result<Vec<crate::agent::Recovery>> {
    if !dir.join("workspace.sqlite3").is_file() {
        return Ok(Vec::new());
    }
    let _exclusive = gate(dir, true)?;
    let mut db = workspace::current_connection(dir)?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if let Some(record) = outcome(&tx)?
        && record.state == "pending"
        && record.previous == env!("CARGO_PKG_VERSION")
    {
        crate::schedule::skip_due(&tx)?;
        tx.execute("UPDATE update_trial SET state='failed' WHERE id=1", [])?;
    }
    let rows = crate::agent::take_recovery(&tx)?;
    tx.execute(
        "UPDATE agent_replies SET status='interrupted' WHERE status='running'",
        [],
    )?;
    tx.execute(
        "UPDATE schedule_runs SET status='interrupted' WHERE status='starting'",
        [],
    )?;
    tx.commit()?;
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn staged() -> (PathBuf, rusqlite::Connection) {
        let dir = Path::new("target").join(format!("trial-{}", getrandom::u64().unwrap()));
        let db = workspace::connection(&dir).unwrap();
        db.execute_batch(
            "PRAGMA journal_mode=WAL;
            INSERT INTO projects(name,folder,shared) VALUES('P','.',0);
            INSERT INTO chats(project,title) VALUES(1,'Keep');
            INSERT INTO messages(chat,body) VALUES(1,'Original');
            INSERT INTO attachments(message,name,mime,data) VALUES(1,'a','text/plain','attached');
            INSERT INTO drafts(chat,folder,version,body,files) VALUES(1,'.',1,'before','[]');",
        )
        .unwrap();
        let source = dir.join("fixture");
        std::fs::write(&source, b"previous runtime").unwrap();
        stage(&dir, "2.0.0", &source).unwrap();
        db.execute_batch(
            "UPDATE drafts SET body='newer edit';
            INSERT INTO schedules(project,name,body,provider,access,days,time,enabled,next)
            VALUES(1,'test','test','acp','read',0,'10:00',1,unixepoch());",
        )
        .unwrap();
        (dir, db)
    }

    #[tokio::test]
    async fn activation_keeps_new_edits_and_skips_due_work_once() {
        let (dir, db) = staged();
        let row = outcome(&db).unwrap().unwrap();
        let copy = rusqlite::Connection::open(dir.join("backups").join(row.backup)).unwrap();
        assert_eq!(
            copy.query_row("SELECT body FROM drafts", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "before"
        );
        assert_eq!(
            copy.query_row("SELECT data FROM attachments", [], |r| r
                .get::<_, String>(0))
                .unwrap(),
            "attached"
        );
        let trial = begin_trial(&dir, "2.0.0").unwrap().unwrap();
        let owner = crate::bind(Some("0")).unwrap();
        let guest = crate::bind(Some("0")).unwrap();
        let addresses = (owner.local_addr().unwrap(), guest.local_addr().unwrap());
        let (_release, waiting) = tokio::sync::watch::channel(false);
        let server = crate::routes(owner, guest, crate::agent::Pool::new(), Some(waiting));
        tokio::pin!(server);
        let readiness = crate::ready(
            server.as_mut(),
            addresses.0,
            addresses.1,
            std::time::Duration::from_secs(5),
        )
        .await;
        assert!(readiness.is_ok());
        assert_eq!(outcome(&db).unwrap().unwrap().state, "probing");
        assert_eq!(gate(&dir, false).unwrap_err(), Error::Running);
        assert!(trial.finish(readiness, |_| panic!()).unwrap());
        assert!(begin_trial(&dir, "2.0.0").unwrap().is_none());
        assert_eq!(outcome(&db).unwrap().unwrap().state, "verified");
        assert_eq!(
            db.query_row(
                "SELECT count(*) FROM schedule_runs WHERE status='missed'",
                [],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
            1
        );
    }

    #[tokio::test]
    async fn bound_ports_without_a_serving_host_never_verify_the_trial() {
        use std::{io, time::Duration};
        for stall in [false, true] {
            let (dir, db) = staged();
            let trial = begin_trial(&dir, "2.0.0").unwrap().unwrap();
            let owner = crate::bind(Some("0")).unwrap();
            let guest = crate::bind(Some("0")).unwrap();
            let server = async {
                if stall {
                    std::future::pending::<()>().await;
                }
                Err(io::Error::other("startup failed"))
            };
            tokio::pin!(server);
            let readiness = crate::ready(
                server.as_mut(),
                owner.local_addr().unwrap(),
                guest.local_addr().unwrap(),
                Duration::from_millis(100),
            )
            .await;
            assert_eq!(
                readiness.as_ref().unwrap_err().kind(),
                if stall {
                    io::ErrorKind::TimedOut
                } else {
                    io::ErrorKind::Other
                }
            );
            assert_eq!(outcome(&db).unwrap().unwrap().state, "probing");
            let mut launched = false;
            assert!(
                !trial
                    .finish(readiness, |path| {
                        assert_eq!(std::fs::read(path)?, b"previous runtime");
                        launched = true;
                        Ok(())
                    })
                    .unwrap()
            );
            assert!(launched);
            assert_eq!(outcome(&db).unwrap().unwrap().state, "restored");
            assert_eq!(
                db.query_row("SELECT body FROM drafts", [], |r| r.get::<_, String>(0))
                    .unwrap(),
                "newer edit"
            );
        }
    }

    #[test]
    fn failed_probe_rolls_back_trial_writes_and_selects_the_previous_runtime() {
        let (dir, db) = staged();
        db.execute_batch(
            "CREATE TRIGGER fail BEFORE UPDATE OF state ON update_trial WHEN NEW.state='verified'
            BEGIN UPDATE drafts SET body='trial edit'; SELECT RAISE(FAIL,'probe failed'); END;",
        )
        .unwrap();
        let trial = begin_trial(&dir, "2.0.0").unwrap().unwrap();
        let mut started = false;
        assert!(
            !trial
                .finish(Ok(()), |path| {
                    assert_eq!(std::fs::read(path)?, b"previous runtime");
                    started = true;
                    Ok(())
                })
                .unwrap()
        );
        assert!(started);
        assert_eq!(outcome(&db).unwrap().unwrap().state, "restored");
        assert_eq!(
            db.query_row("SELECT body FROM drafts", [], |r| r.get::<_, String>(0))
                .unwrap(),
            "newer edit"
        );
        assert_eq!(
            db.query_row("SELECT count(*) FROM messages", [], |r| r.get::<_, i64>(0))
                .unwrap(),
            1
        );
    }

    #[test]
    fn crashed_trial_refuses_a_modified_runtime_or_newer_data() {
        for tamper in [false, true] {
            let (dir, db) = staged();
            drop(begin_trial(&dir, "2.0.0").unwrap());
            if tamper {
                let backup = outcome(&db).unwrap().unwrap().backup;
                std::fs::write(runtime_path(&dir, &backup).unwrap(), b"changed").unwrap();
            } else {
                db.pragma_update(None, "user_version", 999).unwrap();
            }
            let next = begin_trial(&dir, "2.0.0").unwrap().unwrap();
            assert_eq!(next.finish(Ok(()), |_| panic!()), Err(Error::UpgradeFailed));
        }
    }

    #[test]
    fn installation_excludes_workers_in_both_directions() {
        let dir = Path::new("target").join(format!("gate-{}", getrandom::u64().unwrap()));
        let db = workspace::connection(&dir).unwrap();
        let worker = gate(&dir, false).unwrap();
        let next = gate(&dir, false).unwrap();
        drop(worker);
        assert_eq!(gate(&dir, true).unwrap_err(), Error::Running);
        drop(next);
        let update = gate(&dir, true).unwrap();
        assert_eq!(gate(&dir, false).unwrap_err(), Error::Running);
        assert_eq!(gate(&dir, true).unwrap_err(), Error::Running);
        drop(update);
        gate(&dir, false).unwrap();
        idle(&db).unwrap();
        db.execute_batch(
            "PRAGMA foreign_keys=OFF;
            INSERT INTO agent_replies(message,status) VALUES(1,'running');",
        )
        .unwrap();
        assert_eq!(idle(&db), Err(Error::Running));
        db.execute_batch(
            "UPDATE agent_replies SET status='interrupted';
            INSERT INTO schedule_runs(schedule,status) VALUES(1,'starting');",
        )
        .unwrap();
        assert_eq!(idle(&db), Err(Error::Running));
        db.execute_batch(
            "UPDATE schedule_runs SET status='failed';
            INSERT INTO schedules(project,name,body,provider,access,days,time,enabled,next)
            VALUES(1,'test','test','codex','read',0,'10:00',1,unixepoch());",
        )
        .unwrap();
        assert_eq!(idle(&db), Err(Error::Running));
    }
}
