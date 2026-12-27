use crate::{
    files,
    workspace::{Error, Result},
};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{fs, io::Read, path::Path};

#[derive(Clone, Serialize)]
pub struct Command {
    name: String,
    description: String,
}

fn valid(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 96
        && name.as_bytes()[0].is_ascii_alphanumeric()
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"-_:.".contains(&c))
}

pub fn commands(value: &Value) -> Vec<Command> {
    let mut result = Vec::<Command>::new();
    for item in value.as_array().into_iter().flatten().take(256) {
        let Some(raw) = item.as_str().or_else(|| item["name"].as_str()) else {
            continue;
        };
        let name = raw.strip_prefix('/').unwrap_or(raw);
        if !valid(name) || result.iter().any(|c| c.name == name) {
            continue;
        }
        result.push(Command {
            name: name.into(),
            description: item["description"]
                .as_str()
                .unwrap_or_default()
                .chars()
                .take(320)
                .collect(),
        });
    }
    result
}

#[derive(Deserialize)]
pub struct Request {
    project: i64,
    chat: Option<i64>,
    folder: String,
}

#[derive(Serialize)]
pub struct Skill {
    name: String,
    description: String,
    path: String,
    provider: Option<&'static str>,
}

fn descriptor(root: &Path, path: &str) -> Option<String> {
    let file = files::resolve(root, path).ok()?;
    if !file.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(file)
        .ok()?
        .take(16384)
        .read_to_end(&mut bytes)
        .ok()?;
    let text = String::from_utf8_lossy(&bytes);
    if text.trim().is_empty() || text.contains('\0') {
        return None;
    }
    let mut lines = text.lines();
    let mut description = "";
    if lines.next()?.trim() == "---" {
        for line in lines.take_while(|line| line.trim() != "---") {
            if let Some(value) = line.strip_prefix("description:") {
                description = value.trim().trim_matches(['"', '\'']);
            }
            if line.trim() == "user-invocable: false" {
                return None;
            }
        }
    }
    Some(description.chars().take(320).collect())
}

fn scan(request: Request) -> Result<Vec<Skill>> {
    let root = files::project_root(request.project, request.chat, &request.folder)?;
    let mut skills = Vec::new();
    for (dir, provider) in [
        (".agents/skills", None),
        (".claude/skills", Some("claude")),
        (".github/skills", Some("copilot")),
        (".agent/skills", Some("antigravity")),
    ] {
        let Ok(path) = files::resolve(&root, dir) else {
            continue;
        };
        for entry in fs::read_dir(path).map_err(|_| Error::Folder)?.take(256) {
            let entry = entry.map_err(|_| Error::Folder)?;
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if !valid(&name) {
                continue;
            }
            let path = format!("{dir}/{name}/SKILL.md");
            if let Some(description) = descriptor(&root, &path) {
                skills.push(Skill {
                    name,
                    description,
                    path,
                    provider,
                });
            }
        }
    }
    skills.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(skills)
}

pub async fn handle(Json(request): Json<Request>) -> Result<Json<Vec<Skill>>> {
    tokio::task::spawn_blocking(move || scan(request).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}
