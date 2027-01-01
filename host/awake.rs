//! What BrainCode may do on its own while agents work: hold off sleep and continue after a limit.
use crate::{
    agent, folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Deserialize)]
pub struct Request {
    awake: Option<bool>,
    renew: Option<bool>,
}

#[derive(Serialize)]
pub struct Preferences {
    awake: bool,
    pub renew: bool,
}

pub fn read(db: &Connection) -> Result<Preferences> {
    Ok(
        db.query_row("SELECT awake,renew FROM preferences", [], |r| {
            Ok(Preferences {
                awake: r.get(0)?,
                renew: r.get(1)?,
            })
        })?,
    )
}

pub async fn handle(Json(input): Json<Request>) -> Result<Json<Preferences>> {
    tokio::task::spawn_blocking(move || {
        let db = workspace::connection(&folders::data_dir()?)?;
        db.execute(
            "UPDATE preferences SET awake=coalesce(?,awake),renew=coalesce(?,renew)",
            params![input.awake, input.renew],
        )?;
        read(&db).map(Json)
    })
    .await
    .map_err(|_| Error::Storage)?
}

pub fn start(agents: &agent::Pool) {
    let mut hold: Option<Hold> = None;
    let mut tries = 0;
    agents.every(Duration::from_secs(2), move |pool| {
        let wanted = pool.working()
            && folders::data_dir()
                .and_then(|dir| workspace::connection(&dir))
                .and_then(|db| read(&db))
                .is_ok_and(|p| p.awake);
        if !wanted {
            hold = None;
            tries = 0;
        } else if tries < 3 && !hold.as_mut().is_some_and(Hold::alive) {
            hold = Hold::new(tries > 0);
            tries += 1;
        }
    });
}

/// The helper runs `cat`, so it also ends when this process disappears.
#[cfg(target_os = "linux")]
struct Hold(std::process::Child);

#[cfg(target_os = "linux")]
impl Hold {
    fn alive(&mut self) -> bool {
        matches!(self.0.try_wait(), Ok(None))
    }

    /// A desktop lock that did not last is replaced by the one of the system.
    fn new(retry: bool) -> Option<Self> {
        use std::{env, process};
        const REASON: &str = "An agent is working";
        // GNOME decides about automatic sleep itself. Its own lock keeps the Suspend button usable.
        let gnome = env::var("XDG_CURRENT_DESKTOP").is_ok_and(|name| name.contains("GNOME"));
        let command = |name: &str, args: &[&str]| {
            let mut cmd = process::Command::new(name);
            crate::transport::strip_claude(&mut cmd);
            cmd.args(args)
                .stdin(process::Stdio::piped())
                .stdout(process::Stdio::null())
                .stderr(process::Stdio::null())
                .spawn()
                .ok()
        };
        (gnome && !retry)
            .then(|| {
                command(
                    "gnome-session-inhibit",
                    &[
                        "--inhibit=suspend",
                        "--app-id=BrainCode",
                        "--reason",
                        REASON,
                        "cat",
                    ],
                )
            })
            .flatten()
            .or_else(|| {
                command(
                    "systemd-inhibit",
                    &[
                        "--what=idle:sleep",
                        "--who=BrainCode",
                        "--why",
                        REASON,
                        "cat",
                    ],
                )
            })
            .map(Self)
    }
}

#[cfg(target_os = "linux")]
impl Drop for Hold {
    fn drop(&mut self) {
        drop(self.0.stdin.take());
        let _ = self.0.wait();
    }
}

/// Windows ties the request to the thread that makes it, which is the one `start` keeps.
#[cfg(windows)]
struct Hold;

#[cfg(windows)]
#[link(name = "kernel32")]
unsafe extern "system" {
    fn SetThreadExecutionState(flags: u32) -> u32;
}

#[cfg(windows)]
impl Hold {
    fn alive(&mut self) -> bool {
        true
    }

    fn new(_: bool) -> Option<Self> {
        // ES_CONTINUOUS | ES_SYSTEM_REQUIRED. The screen may still turn off.
        (unsafe { SetThreadExecutionState(0x8000_0001) } != 0).then_some(Self)
    }
}

#[cfg(windows)]
impl Drop for Hold {
    fn drop(&mut self) {
        unsafe { SetThreadExecutionState(0x8000_0000) };
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
struct Hold;

#[cfg(not(any(target_os = "linux", windows)))]
impl Hold {
    fn alive(&mut self) -> bool {
        true
    }

    fn new(_: bool) -> Option<Self> {
        None
    }
}
