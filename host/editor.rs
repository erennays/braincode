use crate::{
    files, folders, transport,
    workspace::{Error, Result},
};
use axum::Json;
use serde::Deserialize;
use std::{
    env,
    process::{Command, Stdio},
    thread,
};

#[derive(Deserialize)]
pub struct Request {
    project: i64,
    chat: Option<i64>,
    folder: String,
    path: Option<String>,
}

fn command() -> transport::Result<Vec<String>> {
    // On Windows only a batch file is on PATH, beside the program's own folder.
    #[cfg(windows)]
    if env::var_os("BRAINCODE_EDITOR").is_none() {
        let path = env::var_os("PATH").ok_or("providerMissing")?;
        return env::split_paths(&path)
            .filter(|dir| dir.is_absolute() && dir.join("code.cmd").is_file())
            .filter_map(|dir| Some(dir.parent()?.join("Code.exe")))
            .find(|file| file.is_file())
            .and_then(|file| file.into_os_string().into_string().ok())
            .map(|file| vec![file])
            .ok_or("providerMissing");
    }
    transport::provider_command("code", "BRAINCODE_EDITOR", &[])
}

pub fn available() -> bool {
    command().is_ok()
}

fn open(input: Request) -> Result<()> {
    let root = files::project_root(input.project, input.chat, &input.folder)?;
    let file = input
        .path
        .map(|path| folders::printable(&files::resolve(&root, &path)?));
    let argv = command().map_err(|_| Error::Editor)?;
    let mut cmd = Command::new(&argv[0]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    for (name, _) in env::vars_os() {
        if name.to_string_lossy().starts_with("BRAINCODE_") {
            cmd.env_remove(name);
        }
    }
    let mut child = cmd
        .args(&argv[1..])
        .arg(&input.folder)
        .args(file.transpose()?)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| Error::Editor)?;
    thread::spawn(move || child.wait());
    Ok(())
}

pub async fn handle(Json(input): Json<Request>) -> Result<Json<bool>> {
    tokio::task::spawn_blocking(move || open(input).map(|_| Json(true)))
        .await
        .map_err(|_| Error::Editor)?
}
