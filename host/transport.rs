use crate::{activity::Access, attachments::Attachment};
use serde::Serialize;
use serde_json::Value;
use std::{
    env,
    io::{BufRead, BufReader, Read, Write},
    path::Path,
    process::{Child, Command, Stdio},
    sync::mpsc::{self, Receiver, SyncSender},
    thread,
};

#[derive(Clone, Copy, Serialize)]
pub struct ContextWindow {
    used: u64,
    size: u64,
}

impl ContextWindow {
    pub fn read(used: &Value, size: &Value) -> Option<Self> {
        let (used, size) = (used.as_u64()?, size.as_u64()?);
        (size > 0 && size <= 9_007_199_254_740_991 && used <= size).then_some(Self { used, size })
    }
}

pub type Result<T> = std::result::Result<T, &'static str>;
/// Agents can echo a message with its images.
const MAX_FRAME: u64 = 32 * 1024 * 1024;
pub const MAX_REPLY: usize = 1024 * 1024;

#[derive(Clone, Serialize)]
pub struct Model {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub efforts: Vec<String>,
    #[serde(rename = "defaultEffort", skip_serializing_if = "Option::is_none")]
    pub default_effort: Option<String>,
}

pub struct Turn<'a> {
    pub planning: bool,
    pub body: &'a str,
    pub files: &'a [Attachment],
    pub model: Option<&'a str>,
    pub effort: Option<&'a str>,
    pub access: Access,
    /// Set when the conversation works inside the connected Brain folder.
    pub guard: Option<&'a crate::guard::Guard>,
}

#[derive(Default, Clone, Serialize)]
pub struct Models {
    pub choices: Vec<Model>,
    pub current: Option<String>,
    #[serde(skip)]
    pub key: Option<String>,
    #[serde(skip)]
    pub effort_key: Option<String>,
}

pub fn command(key: &str) -> Result<Vec<String>> {
    let raw = std::env::var(key).map_err(|_| "unconfigured")?;
    let argv: Vec<String> = serde_json::from_str(&raw).map_err(|_| "invalidCommand")?;
    let executable = Path::new(argv.first().ok_or("invalidCommand")?);
    if !executable.is_absolute() || !executable.is_file() {
        return Err("invalidCommand");
    }
    #[cfg(windows)]
    if !argv[0].to_ascii_lowercase().ends_with(".exe") {
        return Err("invalidCommand");
    }
    Ok(argv)
}

pub fn provider_command(name: &str, key: &str, args: &[&str]) -> Result<Vec<String>> {
    let mut argv = if env::var_os(key).is_some() {
        command(key).map_err(|_| "providerPath")?
    } else {
        let path = env::var_os("PATH").ok_or("providerMissing")?;
        let executable = env::split_paths(&path)
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(format!("{name}{}", env::consts::EXE_SUFFIX)))
            .find(|file| file.is_file())
            .ok_or("providerMissing")?;
        vec![
            executable
                .into_os_string()
                .into_string()
                .map_err(|_| "providerPath")?,
        ]
    };
    argv.extend(args.iter().map(|arg| arg.to_string()));
    Ok(argv)
}

pub struct Transport {
    child: Child,
    input: SyncSender<Value>,
    pub output: Receiver<Value>,
}
impl Drop for Transport {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

impl Transport {
    pub fn launch(folder: &str, argv: &[String]) -> Result<Self> {
        let mut cmd = Command::new(&argv[0]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        let mut child = cmd
            .args(&argv[1..])
            .current_dir(folder)
            .env_remove("BRAINCODE_ACP")
            .env_remove("BRAINCODE_CODEX")
            .env_remove("BRAINCODE_CLAUDE")
            .env_remove("BRAINCODE_ANTIGRAVITY")
            .env_remove("BRAINCODE_COPILOT")
            .env_remove("BRAINCODE_DATA_DIR")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "launchFailed")?;
        let mut stdin = child.stdin.take().unwrap();
        let mut stdout = BufReader::new(child.stdout.take().unwrap());
        // Keep both pipes off the control thread so blocked I/O cannot prevent cancellation.
        let (input, writes) = mpsc::sync_channel::<Value>(8);
        let (reads, output) = mpsc::sync_channel(8);
        thread::spawn(move || {
            for packet in writes {
                let mut bytes = packet.to_string().into_bytes();
                bytes.push(b'\n');
                if stdin.write_all(&bytes).and_then(|_| stdin.flush()).is_err() {
                    break;
                }
            }
        });
        thread::spawn(move || {
            loop {
                let mut bytes = Vec::new();
                if stdout
                    .by_ref()
                    .take(MAX_FRAME)
                    .read_until(b'\n', &mut bytes)
                    .is_err()
                    || bytes.last() != Some(&b'\n')
                {
                    break;
                }
                let Ok(packet) = serde_json::from_slice(&bytes) else {
                    break;
                };
                if reads.send(packet).is_err() {
                    break;
                }
            }
        });
        Ok(Self {
            child,
            input,
            output,
        })
    }
    pub fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    pub fn send(&self, packet: Value) -> Result<()> {
        self.input.try_send(packet).map_err(|_| "protocol")
    }
}
