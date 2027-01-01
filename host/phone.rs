use crate::{folders, transport, workspace};
use axum::{Json, extract::State};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    env,
    io::{self, Read},
    path::PathBuf,
    process::{Child, Command, Stdio},
    sync::{Arc, Mutex, mpsc},
    thread,
    time::{Duration, Instant},
};
use tokio::sync::watch;

type Failure = &'static str;
const EXIT: Failure = "unexpectedExit";
const DENIED: Failure = "notPermitted";
const BUSY: Failure = "portBusy";
// The owner may be away from the computer when Tailscale restarts or wakes up.
const RETRY: Duration = Duration::from_secs(60);
const OFFLINE: Failure = "notRunning";

struct Process {
    child: Child,
    #[cfg(windows)]
    _job: transport::windows::Job,
}

impl Drop for Process {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn command() -> Result<Command, Failure> {
    let missing = |reason| {
        if reason == "permissionDenied" {
            DENIED
        } else {
            "notInstalled"
        }
    };
    if env::var_os("BRAINCODE_TAILSCALE").is_some() {
        let argv = transport::command("BRAINCODE_TAILSCALE").map_err(missing)?;
        let mut cmd = Command::new(&argv[0]);
        cmd.args(&argv[1..]);
        return Ok(cmd);
    }
    let path = env::var_os("PATH").unwrap_or_default();
    #[cfg(windows)]
    let usual =
        [
            PathBuf::from(
                env::var_os("ProgramFiles").unwrap_or_else(|| r"C:\Program Files".into()),
            )
            .join("Tailscale"),
        ];
    #[cfg(not(windows))]
    let usual = [
        "/usr/bin",
        "/usr/local/bin",
        "/opt/homebrew/bin",
        "/Applications/Tailscale.app/Contents/MacOS",
    ]
    .map(PathBuf::from);
    transport::find_in_path("tailscale", env::split_paths(&path).chain(usual))
        .map(Command::new)
        .map_err(missing)
}

fn spawn(args: &[&str]) -> Result<Process, Failure> {
    let mut cmd = command()?;
    crate::transport::strip_claude(&mut cmd);
    #[cfg(target_os = "linux")]
    unsafe {
        use std::os::unix::process::CommandExt;
        unsafe extern "C" {
            fn prctl(option: i32, arg: usize, a: usize, b: usize, c: usize) -> i32;
            fn getppid() -> i32;
        }
        let parent = std::process::id() as i32;
        // The spawning thread must live for the entire foreground serve session.
        cmd.pre_exec(move || {
            if prctl(1, 9, 0, 0, 0) != 0 || getppid() != parent {
                return Err(io::Error::from_raw_os_error(1));
            }
            Ok(())
        });
    }
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x08000004);
    let child = cmd
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            if e.kind() == io::ErrorKind::PermissionDenied {
                DENIED
            } else {
                EXIT
            }
        })?;
    #[cfg(windows)]
    let Some(job) = transport::windows::Job::attach(&child) else {
        let mut child = child;
        let _ = child.kill();
        let _ = child.wait();
        return Err(EXIT);
    };
    Ok(Process {
        child,
        #[cfg(windows)]
        _job: job,
    })
}

fn failure(output: &[u8], fallback: Failure) -> Failure {
    let text = String::from_utf8_lossy(output).to_ascii_lowercase();
    if [
        "denied",
        "permission",
        "not permitted",
        "not authorized",
        "operator",
    ]
    .iter()
    .any(|s| text.contains(s))
    {
        DENIED
    } else if ["in use", "already", "occupied"]
        .iter()
        .any(|s| text.contains(s))
    {
        BUSY
    } else {
        fallback
    }
}

// Drain both pipes concurrently. Bound even incomplete lines and never return CLI text to clients.
fn run(args: &[&str], address: Option<&str>) -> Result<(Process, Vec<u8>), Failure> {
    let mut process = spawn(args)?;
    let (tx, rx) = mpsc::sync_channel(4);
    let pipes: [Box<dyn Read + Send>; 2] = [
        Box::new(process.child.stdout.take().unwrap()),
        Box::new(process.child.stderr.take().unwrap()),
    ];
    for (index, mut pipe) in pipes.into_iter().enumerate() {
        let tx = tx.clone();
        thread::spawn(move || {
            let mut buf = [0; 4096];
            while let Ok(n) = pipe.read(&mut buf) {
                if n == 0 {
                    break;
                }
                if tx.send((index, buf[..n].to_vec())).is_err() {
                    let _ = io::copy(&mut pipe, &mut io::sink());
                    break;
                }
            }
        });
    }
    drop(tx);
    let deadline = Instant::now() + Duration::from_secs(5);
    let mut output = [Vec::new(), Vec::new()];
    let fallback = if args[0] == "status" { OFFLINE } else { EXIT };
    loop {
        let remaining = deadline
            .checked_duration_since(Instant::now())
            .ok_or(fallback)?;
        match rx.recv_timeout(remaining) {
            Ok((i, chunk)) => {
                let buf = &mut output[i];
                if buf.len() + chunk.len() > 1024 * 1024 {
                    return Err(EXIT);
                }
                buf.extend(chunk);
                if let Some(address) = address {
                    let text = String::from_utf8_lossy(buf);
                    if text.contains("Available within your tailnet:")
                        && text.contains(address)
                        && process.child.try_wait().map_err(|_| EXIT)?.is_none()
                    {
                        return Ok((process, Vec::new()));
                    }
                }
            }
            Err(mpsc::RecvTimeoutError::Timeout) => return Err(fallback),
            Err(mpsc::RecvTimeoutError::Disconnected) => {
                if let Some(status) = process.child.try_wait().map_err(|_| EXIT)? {
                    if status.success() && address.is_none() {
                        return Ok((process, std::mem::take(&mut output[0])));
                    }
                    return Err(failure(&output.concat(), fallback));
                }
                thread::sleep(Duration::from_millis(10));
            }
        }
    }
}

fn json(args: &[&str]) -> Result<Value, Failure> {
    serde_json::from_slice(&run(args, None)?.1).map_err(|_| EXIT)
}

fn occupied(config: &Value, port: u16) -> bool {
    config["TCP"].get(port.to_string()).is_some()
        || config["Web"]
            .as_object()
            .is_some_and(|web| web.keys().any(|key| key.ends_with(&format!(":{port}"))))
        || config["Foreground"]
            .as_object()
            .is_some_and(|fg| fg.values().any(|entry| occupied(entry, port)))
}

fn open(reader: u16, preferred: u16) -> Result<(Process, String, u16), Failure> {
    let status = json(&["status", "--json"])?;
    if status["BackendState"] != "Running" {
        return Err(OFFLINE);
    }
    let dns = status["Self"]["DNSName"]
        .as_str()
        .ok_or(OFFLINE)?
        .trim_end_matches('.');
    if dns.is_empty()
        || dns.len() > 253
        || !dns
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b".-".contains(&b))
    {
        return Err(EXIT);
    }
    if !status["CertDomains"]
        .as_array()
        .is_some_and(|domains| domains.iter().any(|d| d == dns))
    {
        return Err("noCertificates");
    }
    let config = json(&["serve", "status", "--json"])?;
    if !config.is_object() && !config.is_null() {
        return Err(EXIT);
    }
    let port = std::iter::once(preferred)
        .chain(8443..=8445)
        .find(|&p| !occupied(&config, p))
        .ok_or(BUSY)?;
    let host = format!("{dns}:{port}");
    let (process, _) = run(
        &[
            "serve",
            &format!("--https={port}"),
            &format!("http://127.0.0.1:{reader}"),
        ],
        Some(&format!("https://{host}")),
    )?;
    Ok((process, host, port))
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Action {
    Status,
    Open,
    Close,
}

#[derive(Clone, Default, Serialize)]
pub struct Status {
    enabled: bool,
    address: Option<String>,
    error: Option<Failure>,
}

#[derive(Clone, Default)]
struct Session(Arc<Mutex<Option<(Process, String)>>>);

impl Session {
    fn host(&self) -> Option<String> {
        let mut session = self.0.lock().ok()?;
        let (process, host) = session.as_mut()?;
        if matches!(process.child.try_wait(), Ok(None)) {
            return Some(host.clone());
        }
        *session = None;
        None
    }

    fn change(
        &self,
        reader: u16,
        action: Action,
        status: &mut Status,
    ) -> workspace::Result<Status> {
        if status.address.is_some() && self.host().is_none() {
            status.error = Some(EXIT);
            status.address = None;
        }
        match action {
            Action::Close => {
                *self.0.lock().map_err(|_| workspace::Error::Storage)? = None;
                status.address = None;
                status.error = None;
                workspace::connection(&folders::data_dir()?)?
                    .execute("UPDATE phone_access SET enabled=0", [])?;
                status.enabled = false;
            }
            Action::Open if status.address.is_none() => {
                let db = workspace::connection(&folders::data_dir()?)?;
                let preferred = db.query_row(
                    "UPDATE phone_access SET enabled=1 RETURNING port",
                    [],
                    |r| r.get(0),
                )?;
                status.enabled = true;
                match open(reader, preferred) {
                    Ok((process, host, port)) => {
                        db.execute("UPDATE phone_access SET port=?", [port])?;
                        status.address = Some(format!("https://{host}"));
                        *self.0.lock().map_err(|_| workspace::Error::Storage)? =
                            Some((process, host));
                        status.error = None;
                    }
                    Err(reason) => status.error = Some(reason),
                }
            }
            _ => {}
        }
        Ok(status.clone())
    }
}

type Request = (
    Action,
    tokio::sync::oneshot::Sender<workspace::Result<Status>>,
);

#[derive(Clone)]
pub struct Access {
    sender: mpsc::SyncSender<Request>,
    session: Session,
}

fn enabled() -> workspace::Result<bool> {
    let db = workspace::current_connection(&folders::data_dir()?)?;
    Ok(db.query_row("SELECT enabled FROM phone_access", [], |r| r.get(0))?)
}

impl Access {
    pub fn new(reader: u16, waiting: Option<watch::Receiver<bool>>) -> Self {
        let (sender, requests) = mpsc::sync_channel::<Request>(8);
        let session = Session::default();
        let worker = session.clone();
        let runtime = tokio::runtime::Handle::current();
        thread::spawn(move || {
            if let Some(mut waiting) = waiting
                && runtime
                    .block_on(waiting.wait_for(|active| *active))
                    .is_err()
            {
                return;
            }
            let mut status = Status::default();
            if enabled() == Ok(true) {
                let _ = worker.change(reader, Action::Open, &mut status);
            }
            let mut tried = Instant::now();
            loop {
                match requests.recv_timeout(Duration::from_secs(2)) {
                    Ok((action, reply)) => {
                        let _ = reply.send(worker.change(reader, action, &mut status));
                    }
                    Err(mpsc::RecvTimeoutError::Timeout) => {}
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
                if worker.host().is_some() {
                    tried = Instant::now();
                } else if status.enabled && tried.elapsed() >= RETRY {
                    let _ = worker.change(reader, Action::Open, &mut status);
                    tried = Instant::now();
                }
            }
        });
        Self { sender, session }
    }

    pub fn accepts(&self, host: &str) -> bool {
        self.session.host().as_deref() == Some(host)
    }
}

pub async fn handle(
    State(access): State<Access>,
    Json(action): Json<Action>,
) -> workspace::Result<Json<Status>> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    access
        .sender
        .try_send((action, tx))
        .map_err(|_| workspace::Error::Running)?;
    rx.await.map_err(|_| workspace::Error::Storage)?.map(Json)
}
