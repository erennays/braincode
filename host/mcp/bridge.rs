//! ACP and Codex don't guarantee a permission request for every tool. Give
//! them a stdio relay. Only the host knows the upstream environment, and it
//! forwards tools/call only after a one-shot decision.
use super::{Config, Control, Value, json};
use crate::{activity::Approval, transport::Transport};
use std::{
    env,
    io::{self, BufReader, Read, Write},
    net::{Shutdown, SocketAddr, TcpListener, TcpStream},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    thread,
    time::Duration,
};

pub fn relay() -> bool {
    if env::args_os().nth(1).as_deref() != Some(std::ffi::OsStr::new("--braincode-mcp-relay")) {
        return false;
    }
    let _ = copy();
    true
}

fn copy() -> io::Result<()> {
    let port = env::var("BRAINCODE_RELAY_PORT")
        .ok()
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or(io::ErrorKind::InvalidInput)?;
    let mut socket = TcpStream::connect(("127.0.0.1", port))?;
    socket.write_all(
        env::var("BRAINCODE_RELAY_KEY")
            .unwrap_or_default()
            .as_bytes(),
    )?;
    let mut writer = socket.try_clone()?;
    thread::spawn(move || {
        let _ = io::copy(&mut io::stdin().lock(), &mut writer);
        let _ = writer.shutdown(Shutdown::Both);
    });
    io::copy(&mut socket, &mut io::stdout().lock())?;
    Ok(())
}

pub(super) struct Gate {
    addr: SocketAddr,
    pub name: String,
    pub failed: Arc<AtomicBool>,
    stopped: Arc<AtomicBool>,
}
impl Drop for Gate {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Release);
        let _ = TcpStream::connect_timeout(&self.addr, Duration::from_millis(100));
    }
}

pub(super) fn start(config: Config, folder: String, control: Control) -> Option<(Gate, Config)> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).ok()?;
    let addr = listener.local_addr().ok()?;
    let key = format!(
        "{:016x}{:016x}",
        getrandom::u64().ok()?,
        getrandom::u64().ok()?
    );
    let relay = Config {
        name: config.name.clone(),
        command: env::current_exe()
            .ok()?
            .into_os_string()
            .into_string()
            .ok()?,
        args: vec!["--braincode-mcp-relay".into()],
        values: [
            ("BRAINCODE_RELAY_PORT".into(), addr.port().to_string()),
            ("BRAINCODE_RELAY_KEY".into(), key.clone()),
        ]
        .into(),
        ..Default::default()
    };
    let stopped = Arc::new(AtomicBool::new(false));
    let failed = Arc::new(AtomicBool::new(false));
    let gate = Gate {
        failed: failed.clone(),
        name: config.name.clone(),
        addr,
        stopped: stopped.clone(),
    };
    thread::Builder::new()
        .spawn(move || {
            while !stopped.load(Ordering::Acquire) {
                let Ok((mut socket, _)) = listener.accept() else {
                    break;
                };
                if stopped.load(Ordering::Acquire) {
                    break;
                }
                let mut token = [0u8; 32];
                if socket
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .is_err()
                    || socket.read_exact(&mut token).is_err()
                    || token != key.as_bytes()
                {
                    continue;
                }
                let _ = socket.set_read_timeout(None);
                let _ = socket.set_write_timeout(Some(Duration::from_secs(5)));
                failed.store(false, Ordering::Release);
                if !serve(socket, &config, &folder, &control, &stopped) {
                    failed.store(true, Ordering::Release);
                }
            }
        })
        .ok()?;
    Some((gate, relay))
}

fn serve(
    mut socket: TcpStream,
    config: &Config,
    folder: &str,
    control: &Control,
    stopped: &AtomicBool,
) -> bool {
    enum Event {
        Request(Value),
        Response(Value),
        Closed,
        Failed,
    }
    let mut argv = vec![config.command.clone()];
    argv.extend(config.args.clone());
    let secrets: Vec<_> = config.values.values().cloned().collect();
    let Ok(mut server) =
        Transport::configured(folder, &argv, &config.values, secrets.clone(), false)
    else {
        return false;
    };
    let Ok(reader) = socket.try_clone() else {
        return false;
    };
    let (send, requests) = std::sync::mpsc::sync_channel(8);
    let output = std::mem::replace(&mut server.output, std::sync::mpsc::channel().1);
    let responses = send.clone();
    thread::spawn(move || {
        while let Ok(Ok(frame)) = output.recv() {
            if responses.send(Event::Response(frame)).is_err() {
                return;
            }
        }
        let _ = responses.send(Event::Failed);
    });
    thread::spawn(move || {
        let mut input = BufReader::new(reader);
        while let Some(Ok(packet)) = crate::transport::read_frame(&mut input, 4 * 1024 * 1024) {
            if send.send(Event::Request(packet)).is_err() {
                return;
            }
        }
        let _ = send.send(Event::Closed);
    });
    let mut healthy = true;
    while !stopped.load(Ordering::Acquire) {
        match requests.recv_timeout(Duration::from_millis(500)) {
            Ok(Event::Response(response)) => {
                if writeln!(socket, "{response}").is_err() {
                    break;
                }
            }
            Ok(Event::Failed) => {
                healthy = false;
                break;
            }
            Ok(Event::Closed) => break,
            Ok(Event::Request(mut packet)) => {
                super::redact(&mut packet, &secrets);
                let method = packet["method"].as_str();
                let allowed = match method {
                    Some("tools/call") => {
                        let p = &packet["params"];
                        p["name"].as_str().is_some_and(|name| {
                            !name.is_empty()
                                && control.ask_mcp(
                                    Approval {
                                        id: 0,
                                        kind: "other",
                                        title: format!("{} · {name}", config.name),
                                        detail: p["arguments"].to_string(),
                                        reason: None,
                                        repeats: false,
                                        token: Value::Null,
                                    },
                                    stopped,
                                )
                        })
                    }
                    Some(
                        "initialize"
                        | "ping"
                        | "tools/list"
                        | "notifications/initialized"
                        | "notifications/cancelled"
                        | "notifications/progress",
                    ) => true,
                    None => packet.is_object() && packet.get("method").is_none(),
                    _ => false,
                };
                if allowed {
                    if server.send(packet).is_err() {
                        break;
                    }
                } else if let Some(id) = packet.get("id") {
                    let reply = json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Request declined"}});
                    if writeln!(socket, "{reply}").is_err() {
                        break;
                    }
                }
            }
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            Err(_) => (),
        }
    }
    let _ = socket.shutdown(Shutdown::Both);
    healthy
}
