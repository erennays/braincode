use crate::{activity::Access, attachments::Attachment};
use serde::Serialize;
use serde_json::Value;
use std::{
    env,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::mpsc::{self, Receiver, SyncSender, TrySendError},
    thread,
};

// Strip by name so launching another CLI never requires reading a credential.
pub(crate) const CLAUDE_ENV: &[&str] = &[
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_OAUTH_TOKEN",
    "CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR",
    "CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR",
    "CLAUDE_CONFIG_DIR",
    "CLAUDE_CODE_USE_BEDROCK",
    "CLAUDE_CODE_USE_VERTEX",
    "CLAUDE_CODE_USE_FOUNDRY",
    "ANTHROPIC_FOUNDRY_API_KEY",
    "ANTHROPIC_FOUNDRY_RESOURCE",
    "ANTHROPIC_FOUNDRY_BASE_URL",
    "ANTHROPIC_VERTEX_PROJECT_ID",
    "ANTHROPIC_VERTEX_BASE_URL",
    "ANTHROPIC_BEDROCK_BASE_URL",
    "AWS_BEARER_TOKEN_BEDROCK",
    "CLAUDE_CODE_OAUTH_REFRESH_TOKEN",
    "CLAUDE_CODE_OAUTH_SCOPES",
    "CLAUDE_CODE_USE_ANTHROPIC_AWS",
    "ANTHROPIC_CUSTOM_HEADERS",
    "CLAUDE_CODE_CLIENT_CERT",
    "CLAUDE_CODE_CLIENT_KEY",
    "CLAUDE_CODE_CLIENT_KEY_PASSPHRASE",
];

pub(crate) fn strip_claude(cmd: &mut Command) {
    for name in CLAUDE_ENV {
        cmd.env_remove(name);
    }
}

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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub images: Option<bool>,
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

#[cfg(unix)]
fn executable_file(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path)
        .map(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

#[cfg(not(unix))]
fn executable_file(path: &Path) -> bool {
    path.is_file()
}

pub(crate) fn find_in_path(name: &str, dirs: impl IntoIterator<Item = PathBuf>) -> Result<PathBuf> {
    let mut denied = false;
    for dir in dirs.into_iter().filter(|dir| dir.is_absolute()) {
        let candidate = dir.join(format!("{name}{}", env::consts::EXE_SUFFIX));
        if !candidate.is_file() {
            continue;
        }
        if executable_file(&candidate) {
            return Ok(candidate);
        }
        denied = true;
    }
    Err(if denied {
        "permissionDenied"
    } else {
        "providerMissing"
    })
}

pub fn version(value: &Value) -> Option<String> {
    let number = value.as_str()?.trim_start_matches('v');
    let fields: Vec<_> = number.split('.').collect();
    (number.len() <= 24
        && (2..=4).contains(&fields.len())
        && fields
            .iter()
            .all(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())))
    .then(|| number.to_owned())
}

pub fn command(key: &str) -> Result<Vec<String>> {
    let raw = std::env::var(key).map_err(|_| "unconfigured")?;
    let argv: Vec<String> = serde_json::from_str(&raw).map_err(|_| "invalidCommand")?;
    validate(argv.first().ok_or("invalidCommand")?)?;
    Ok(argv)
}

pub fn validate(path: &str) -> Result<()> {
    let executable = Path::new(path);
    if !executable.is_absolute() || !executable.is_file() {
        return Err("invalidCommand");
    }
    #[cfg(windows)]
    if !path.to_ascii_lowercase().ends_with(".exe") {
        return Err("invalidCommand");
    }
    if !executable_file(executable) {
        return Err("permissionDenied");
    }
    Ok(())
}

pub fn launcher(path: Option<&str>, name: &str, key: &str, args: &[&str]) -> Result<Vec<String>> {
    if let Some(path) = path {
        validate(path)?;
        let mut argv = vec![path.into()];
        argv.extend(args.iter().map(|v| v.to_string()));
        return Ok(argv);
    }
    if name.is_empty() {
        command(key)
    } else {
        provider_command(name, key, args)
    }
}

pub fn provider_command(name: &str, key: &str, args: &[&str]) -> Result<Vec<String>> {
    let mut argv = if env::var_os(key).is_some() {
        command(key).map_err(|e| {
            if e == "permissionDenied" {
                e
            } else {
                "providerPath"
            }
        })?
    } else {
        let path = env::var_os("PATH").ok_or("providerMissing")?;
        let executable = find_in_path(name, env::split_paths(&path))?;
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

pub(crate) fn read_frame(reader: &mut impl BufRead, max_frame: u64) -> Option<Result<Value>> {
    let mut bytes = Vec::new();
    match reader
        .by_ref()
        .take(max_frame + 1)
        .read_until(b'\n', &mut bytes)
    {
        Ok(0) | Err(_) => None,
        Ok(_) if bytes.len() as u64 > max_frame => Some(Err("tooLarge")),
        Ok(_) if bytes.last() != Some(&b'\n') => Some(Err("protocol")),
        Ok(_) => Some(serde_json::from_slice(&bytes).map_err(|_| "protocol")),
    }
}

pub struct Transport {
    process: Option<std::sync::Arc<std::sync::atomic::AtomicU32>>,
    child: Child,
    #[cfg(windows)]
    job: windows::Job,
    #[cfg(target_os = "linux")]
    marker: String,
    input: SyncSender<Value>,
    pub output: Receiver<Result<Value>>,
}
impl Drop for Transport {
    fn drop(&mut self) {
        if let Some(pid) = &self.process {
            let _ = pid.compare_exchange(
                self.child.id(),
                0,
                std::sync::atomic::Ordering::Relaxed,
                std::sync::atomic::Ordering::Relaxed,
            );
        }
        #[cfg(unix)]
        {
            unsafe extern "C" {
                fn kill(pid: i32, signal: i32) -> i32;
            }
            // The provider leads a private process group, including ordinary tool subprocesses.
            unsafe {
                kill(-(self.child.id() as i32), 9);
            }
            // Claude Code starts each command in a new session, outside that group.
            // Repeat because a process may fork while the list is read.
            #[cfg(target_os = "linux")]
            for _ in 0..10 {
                let rest = marked(&self.marker);
                if rest.is_empty() {
                    break;
                }
                for pid in rest {
                    unsafe {
                        kill(pid, 9);
                    }
                }
                thread::sleep(std::time::Duration::from_millis(5));
            }
        }
        #[cfg(windows)]
        self.job.terminate();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// Finds processes that inherited this session's marker, even after reparenting.
#[cfg(target_os = "linux")]
fn marked(marker: &str) -> Vec<i32> {
    std::fs::read_dir("/proc")
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let pid = entry.file_name().to_str()?.parse().ok()?;
            let vars = std::fs::read(entry.path().join("environ")).ok()?;
            vars.split(|b| *b == 0)
                .any(|v| v == marker.as_bytes())
                .then_some(pid)
        })
        .collect()
}

impl Transport {
    pub fn track(mut self, control: &crate::activity::Control) -> Self {
        control
            .process
            .store(self.child.id(), std::sync::atomic::Ordering::Relaxed);
        self.process = Some(control.process.clone());
        self
    }

    pub fn launch(folder: &str, argv: &[String], servers: &crate::mcp::Servers) -> Result<Self> {
        Self::configured(
            folder,
            argv,
            &Default::default(),
            servers.redactions(),
            false,
        )
    }

    pub fn configured(
        folder: &str,
        argv: &[String],
        env: &std::collections::BTreeMap<String, String>,
        secrets: Vec<String>,
        claude: bool,
    ) -> Result<Self> {
        let mut cmd = Command::new(&argv[0]);
        if !claude {
            strip_claude(&mut cmd);
            for name in [
                "AWS_ACCESS_KEY_ID",
                "AWS_SECRET_ACCESS_KEY",
                "AWS_SESSION_TOKEN",
                "AWS_WEB_IDENTITY_TOKEN_FILE",
                "GOOGLE_APPLICATION_CREDENTIALS",
                "GOOGLE_CLOUD_ACCESS_TOKEN",
                "AZURE_CLIENT_SECRET",
                "AZURE_FEDERATED_TOKEN_FILE",
            ] {
                cmd.env_remove(name);
            }
        }
        cmd.envs(env);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000 | 0x4); // CREATE_NO_WINDOW | CREATE_SUSPENDED
        }
        #[cfg(unix)]
        std::os::unix::process::CommandExt::process_group(&mut cmd, 0);
        #[cfg(target_os = "linux")]
        let marker = {
            use std::sync::atomic::{AtomicU64, Ordering};
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let started = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.as_nanos());
            let id = format!(
                "{}-{started}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            );
            cmd.env("BRAINCODE_SESSION", &id);
            format!("BRAINCODE_SESSION={id}")
        };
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
            .map_err(|error| match error.kind() {
                std::io::ErrorKind::PermissionDenied => "permissionDenied",
                _ => "launchFailed",
            })?;
        #[cfg(windows)]
        let Some(job) = windows::Job::attach(&child) else {
            let _ = child.kill();
            let _ = child.wait();
            return Err("launchFailed");
        };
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
            while let Some(mut frame) = read_frame(&mut stdout, MAX_FRAME) {
                if let Ok(packet) = &mut frame
                    && !secrets.is_empty()
                {
                    crate::mcp::redact(packet, &secrets);
                }
                let stop = frame.is_err();
                if reads.send(frame).is_err() || stop {
                    break;
                }
            }
        });
        Ok(Self {
            process: None,
            child,
            #[cfg(windows)]
            job,
            #[cfg(target_os = "linux")]
            marker,
            input,
            output,
        })
    }
    pub fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    pub fn send(&self, packet: Value) -> Result<()> {
        self.input.try_send(packet).map_err(|error| match error {
            TrySendError::Disconnected(_) => "disconnected",
            TrySendError::Full(_) => "protocol",
        })
    }
}

#[cfg(windows)]
pub(crate) mod windows {
    use std::{
        os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle, RawHandle},
        process::Child,
        ptr::null,
    };

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateJobObjectW(attributes: *const (), name: *const u16) -> RawHandle;
        fn SetInformationJobObject(
            job: RawHandle,
            class: u32,
            info: *const Limits,
            size: u32,
        ) -> i32;
        fn AssignProcessToJobObject(job: RawHandle, process: RawHandle) -> i32;
        fn TerminateJobObject(job: RawHandle, code: u32) -> i32;
    }
    #[link(name = "ntdll")]
    unsafe extern "system" {
        fn NtResumeProcess(process: RawHandle) -> i32;
    }

    // JOBOBJECT_EXTENDED_LIMIT_INFORMATION on 64-bit Windows.
    #[repr(C)]
    #[derive(Default)]
    struct Limits {
        time: [i64; 2],
        flags: u32,
        working_set: [usize; 2],
        processes: u32,
        affinity: usize,
        priority: [u32; 2],
        io: [u64; 6],
        memory: [usize; 4],
    }

    pub struct Job(OwnedHandle);
    impl Job {
        pub fn attach(child: &Child) -> Option<Self> {
            // std closes the primary thread handle. Resume the suspended process only
            // after job assignment so even tools launched at startup belong to it.
            unsafe {
                let handle = CreateJobObjectW(null(), null());
                if handle.is_null() {
                    return None;
                }
                let job = Self(OwnedHandle::from_raw_handle(handle));
                let limits = Limits {
                    flags: 0x2000,
                    ..Limits::default()
                }; // KILL_ON_JOB_CLOSE
                (SetInformationJobObject(handle, 9, &limits, size_of::<Limits>() as u32) != 0
                    && AssignProcessToJobObject(handle, child.as_raw_handle()) != 0
                    && NtResumeProcess(child.as_raw_handle()) >= 0)
                    .then_some(job)
            }
        }
        pub fn terminate(&self) {
            unsafe {
                TerminateJobObject(self.0.as_raw_handle(), 1);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn read_frame_separates_eof_corrupt_json_and_oversized_messages() {
        let mut valid = Cursor::new(b"{\"ok\":true}\n".as_slice());
        assert_eq!(read_frame(&mut valid, 64).unwrap().unwrap()["ok"], true);
        assert!(read_frame(&mut valid, 64).is_none());

        let mut corrupt = Cursor::new(b"{bad json\n".as_slice());
        assert_eq!(read_frame(&mut corrupt, 64), Some(Err("protocol")));

        let mut truncated = Cursor::new(b"{\"ok\":true}".as_slice());
        assert_eq!(read_frame(&mut truncated, 64), Some(Err("protocol")));

        let mut oversized = Cursor::new(b"{\"data\":\"0123456789\"}\n".as_slice());
        assert_eq!(read_frame(&mut oversized, 10), Some(Err("tooLarge")));
    }

    #[cfg(unix)]
    #[test]
    fn path_discovery_skips_non_executable_files_and_reports_permission_denied() {
        use std::os::unix::fs::PermissionsExt;
        let base = Path::new("target").join(format!("path-perm-{}", getrandom::u64().unwrap()));
        let first = base.join("first");
        let second = base.join("second");
        std::fs::create_dir_all(&first).unwrap();
        std::fs::create_dir_all(&second).unwrap();
        let blocked = first.join("tool");
        std::fs::write(&blocked, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&blocked, std::fs::Permissions::from_mode(0o644)).unwrap();
        let abs_first = std::fs::canonicalize(&first).unwrap();
        let abs_second = std::fs::canonicalize(&second).unwrap();
        assert_eq!(
            find_in_path("tool", [abs_first.clone()]),
            Err("permissionDenied")
        );
        let runnable = second.join("tool");
        std::fs::write(&runnable, "#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&runnable, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(
            find_in_path("tool", [abs_first, abs_second.clone()]).unwrap(),
            abs_second.join("tool")
        );
        let _ = std::fs::remove_dir_all(base);
    }
}
