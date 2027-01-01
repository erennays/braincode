use crate::{
    files, folders, transport,
    workspace::{Error, Result},
};
use axum::Json;
use serde::Deserialize;
use std::{
    env,
    path::PathBuf,
    process::{Command, Stdio},
    thread,
};

#[derive(Deserialize)]
pub struct Request {
    project: i64,
    chat: Option<i64>,
    folder: String,
    path: Option<String>,
    editor: Option<String>,
}

/// The name on `PATH` and, on Windows, the program behind it.
const EDITORS: [(&str, &str); 14] = [
    ("code", "Code"),
    ("cursor", "Cursor"),
    ("windsurf", "Windsurf"),
    ("zed", "Zed"),
    ("codium", "VSCodium"),
    ("subl", "sublime_text"),
    ("idea", "idea64"),
    ("clion", "clion64"),
    ("webstorm", "webstorm64"),
    ("pycharm", "pycharm64"),
    ("rustrover", "rustrover64"),
    ("goland", "goland64"),
    ("rider", "rider64"),
    ("phpstorm", "phpstorm64"),
];
/// The file manager. It is always there on a desktop.
const FILES: &str = if cfg!(windows) {
    "explorer"
} else if cfg!(target_os = "macos") {
    "open"
} else {
    "xdg-open"
};

fn directories() -> Vec<PathBuf> {
    env::var_os("PATH")
        .map(|path| env::split_paths(&path).collect())
        .unwrap_or_default()
}

#[cfg_attr(not(windows), allow(unused_variables))]
fn find(name: &str, program: &str, dirs: &[PathBuf]) -> Option<PathBuf> {
    // On Windows an editor usually puts only a batch file on PATH, below its own folder.
    #[cfg(windows)]
    if let Some(file) = dirs
        .iter()
        .filter(|dir| dir.is_absolute() && dir.join(format!("{name}.cmd")).is_file())
        .flat_map(|dir| dir.ancestors().take(4))
        .map(|dir| dir.join(format!("{program}.exe")))
        .find(|file| file.is_file())
    {
        return Some(file);
    }
    transport::find_in_path(name, dirs.iter().cloned()).ok()
}

fn command(id: &str) -> Option<Vec<String>> {
    if id == "code" && env::var_os("BRAINCODE_EDITOR").is_some() {
        return transport::command("BRAINCODE_EDITOR").ok();
    }
    let dirs = directories();
    let file = if id == "files" {
        find(FILES, FILES, &dirs)
    } else {
        let (name, program) = EDITORS.iter().find(|(name, _)| *name == id)?;
        find(name, program, &dirs)
    };
    Some(vec![file?.into_os_string().into_string().ok()?])
}

/// The programs that can open a project on this computer.
pub fn available() -> Vec<&'static str> {
    EDITORS
        .iter()
        .map(|(name, _)| *name)
        .chain(["files"])
        .filter(|id| command(id).is_some())
        .collect()
}

fn open(input: Request) -> Result<()> {
    let root = files::project_root(input.project, input.chat, &input.folder)?;
    let id = input.editor.as_deref().unwrap_or("code");
    let file = input
        .path
        .map(|path| files::resolve(&root, &path))
        .transpose()?;
    let targets = if id == "files" {
        // A file manager shows the folder. Opening the file itself could run it.
        let place = match file {
            Some(file) if file.is_dir() => file,
            Some(file) => file.parent().ok_or(Error::Folder)?.to_owned(),
            None => root,
        };
        vec![folders::printable(&place)?]
    } else {
        let mut targets = vec![input.folder];
        if let Some(file) = file {
            targets.push(folders::printable(&file)?);
        }
        targets
    };
    let argv = command(id).ok_or(Error::Editor)?;
    let mut cmd = Command::new(&argv[0]);
    crate::transport::strip_claude(&mut cmd);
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
        .args(targets)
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
