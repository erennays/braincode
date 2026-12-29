use crate::{
    files, folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::{Connection, TransactionBehavior, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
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
    action: Option<Action>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
enum Action {
    Everywhere { name: String, enabled: bool },
    Project { name: String, value: Choice },
    Reset,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Choice {
    Default,
    On,
    Off,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inventory {
    items: Vec<Skill>,
    has_overrides: bool,
}

#[derive(Serialize, Clone, Copy)]
struct Setting {
    everywhere: bool,
    project: Option<bool>,
    enabled: bool,
}

fn settings(db: &Connection, project: i64) -> Result<HashMap<String, Setting>> {
    let mut query = db.prepare(
        "SELECT name, d.name IS NULL, p.enabled
         FROM disabled_skills d FULL JOIN
         (SELECT name, enabled FROM project_skills WHERE project=?) p USING(name)",
    )?;
    let rows = query.query_map([project], |row| {
        let everywhere = row.get(1)?;
        let project: Option<bool> = row.get(2)?;
        Ok((
            row.get(0)?,
            Setting {
                everywhere,
                project,
                enabled: project.unwrap_or(everywhere),
            },
        ))
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

pub fn disabled(db: &Connection, project: i64) -> Result<HashSet<String>> {
    Ok(settings(db, project)?
        .into_iter()
        .filter_map(|(name, s)| (!s.enabled).then_some(name))
        .collect())
}

#[derive(Serialize)]
pub struct Skill {
    name: String,
    description: String,
    path: String,
    provider: Option<&'static str>,
    #[serde(flatten)]
    setting: Setting,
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

fn scan(request: Request) -> Result<Inventory> {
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
                    setting: Setting {
                        everywhere: true,
                        project: None,
                        enabled: true,
                    },
                });
            }
        }
    }
    skills.sort_by(|a, b| a.name.cmp(&b.name));
    let mut db = workspace::connection(&folders::data_dir()?)?;
    let project = request.project;
    let tx = db.transaction_with_behavior(if request.action.is_some() {
        TransactionBehavior::Immediate
    } else {
        TransactionBehavior::Deferred
    })?;
    if workspace::effective_folder(&tx, project, request.chat)? != request.folder {
        return Err(Error::Stale);
    }
    if let Some(action) = request.action {
        if let Action::Everywhere { name, .. } | Action::Project { name, .. } = &action
            && !skills.iter().any(|skill| skill.name == *name)
        {
            return Err(Error::Invalid);
        }
        match action {
            Action::Everywhere { name, enabled } => {
                if enabled {
                    tx.execute("DELETE FROM disabled_skills WHERE name=?", [name])?;
                } else {
                    tx.execute("INSERT OR IGNORE INTO disabled_skills VALUES(?)", [name])?;
                }
            }
            Action::Project {
                name,
                value: Choice::Default,
            } => {
                tx.execute(
                    "DELETE FROM project_skills WHERE project=? AND name=?",
                    params![project, name],
                )?;
            }
            Action::Project { name, value } => {
                tx.execute(
                    "INSERT INTO project_skills VALUES(?,?,?) ON CONFLICT(project,name)
                    DO UPDATE SET enabled=excluded.enabled",
                    params![project, name, matches!(value, Choice::On)],
                )?;
            }
            Action::Reset => {
                tx.execute("DELETE FROM project_skills WHERE project=?", [project])?;
            }
        }
    }
    let settings = settings(&tx, project)?;
    tx.commit()?;
    for skill in &mut skills {
        if let Some(setting) = settings.get(&skill.name) {
            skill.setting = *setting;
        }
    }
    Ok(Inventory {
        items: skills,
        has_overrides: settings.values().any(|s| s.project.is_some()),
    })
}

pub async fn handle(Json(request): Json<Request>) -> Result<Json<Inventory>> {
    tokio::task::spawn_blocking(move || scan(request).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}
