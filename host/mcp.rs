//! The browser sees public launch settings and variable names only. Hidden values
//! stay on the host even during preview, editing and import.
mod bridge;
mod import;
mod private;

use crate::{
    activity::{Access, Control},
    agent::Provider,
    catalog::{Action, Choice},
    folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::BTreeMap, env};

type Fields = BTreeMap<String, String>;
#[derive(Default, Clone, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
struct Config {
    name: String,
    command: String,
    args: Vec<String>,
    url: String,
    values: Fields,
}

fn variable(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 128
        && !key.as_bytes()[0].is_ascii_digit()
        && key.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
}
fn reference(value: &str) -> Option<(&str, &str)> {
    let (prefix, rest) = value.split_once("${")?;
    let key = rest.strip_suffix('}')?;
    (variable(key) && matches!(prefix, "" | "Bearer ")).then_some((prefix, key))
}

impl Config {
    fn valid(&self) -> bool {
        let local = self.url.is_empty();
        let name = &self.name;
        if !crate::catalog::valid(name)
            || name.contains(['.', ':'])
            || name.contains("__")
            || self.values.len() > 64
            || self.args.len() > 128
            || self.values.iter().any(|(k, v)| {
                !(variable(k) || !local && variable(&k.replace('-', "_")))
                    || v.is_empty()
                    || v.len() > 8192
                    || v.contains(['\0', '\r', '\n'])
                    || v.contains("${") && reference(v).is_none()
            })
        {
            return false;
        }
        if local {
            return !self.command.trim().is_empty()
                && self.command.len() <= 2048
                && !self.command.contains(['\0', '\r', '\n', '$'])
                && self.args.iter().all(|s| {
                    s.len() <= 4096
                        && !s.contains(['\0', '\n', '\r', '$', '?'])
                        && !(s.contains("://") && s.contains('@'))
                        && ![
                            "token",
                            "password",
                            "api-key",
                            "api_key",
                            "secret",
                            "authorization",
                        ]
                        .iter()
                        .any(|key| s.to_lowercase().contains(key))
                });
        }
        let Ok(uri) = self.url.parse::<axum::http::Uri>() else {
            return false;
        };
        self.command.is_empty()
            && self.args.is_empty()
            && self.url.len() <= 2048
            && !self.url.contains(['@', '?', '#', '\\', '$'])
            && uri.host().is_some_and(|h| {
                !h.is_empty()
                    && (uri.scheme_str() == Some("https")
                        || uri.scheme_str() == Some("http")
                            && (self.values.is_empty()
                                || matches!(h, "localhost" | "127.0.0.1" | "[::1]")))
            })
    }

    fn preview(&self) -> Value {
        let mut public = json!(self);
        for (key, value) in &self.values {
            if reference(value).is_none() {
                public["values"][key] = Value::Null;
            }
        }
        public
    }

    fn public_fields_safe(&self) -> bool {
        self.values.values().all(|value| {
            let secret = value.strip_prefix("Bearer ").unwrap_or(value);
            !self.args.iter().chain([&self.command, &self.url]).any(|s| {
                !secret.is_empty() && (s == secret || secret.len() >= 6 && s.contains(secret))
            })
        })
    }

    fn resolve(&mut self) -> bool {
        for value in self.values.values_mut() {
            if let Some((prefix, key)) = reference(value) {
                let Ok(secret) = env::var(key) else {
                    return false;
                };
                if secret.is_empty() || secret.contains(['\r', '\n']) {
                    return false;
                }
                *value = format!("{prefix}{secret}");
            }
        }
        self.public_fields_safe()
    }
}

#[derive(Deserialize)]
struct Request {
    project: i64,
    folder: String,
    chat: Option<i64>,
    #[serde(flatten)]
    op: Operation,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum Operation {
    List,
    Discover,
    Set {
        action: Action,
    },
    Remove {
        name: String,
        confirmed: bool,
    },
    Save {
        config: Config,
        source: Option<String>,
        hidden: Vec<String>,
        confirmed: bool,
        edit: bool,
    },
}

fn update(db: &Connection, project: i64, action: Action) -> Result<()> {
    match action {
        Action::Everywhere { name, enabled } => {
            if db.execute(
                "UPDATE mcp_servers SET enabled=? WHERE name=?",
                params![enabled, name],
            )? != 1
            {
                return Err(Error::Stale);
            }
            db.execute(
                "DELETE FROM project_mcp WHERE name=? AND enabled=?",
                params![name, enabled],
            )?;
        }
        Action::Project { name, value } => {
            let default: bool = db.query_row(
                "SELECT enabled FROM mcp_servers WHERE name=?",
                [&name],
                |r| r.get(0),
            )?;
            db.execute(
                "DELETE FROM project_mcp WHERE project=? AND name=?",
                params![project, name],
            )?;
            if !matches!(value, Choice::Default) && default != matches!(value, Choice::On) {
                db.execute(
                    "INSERT INTO project_mcp VALUES(?,?,?)",
                    params![project, name, !default],
                )?;
            }
        }
        Action::Reset => {
            db.execute("DELETE FROM project_mcp WHERE project=?", [project])?;
        }
    }
    Ok(())
}
fn configs(db: &Connection, project: i64) -> Result<Vec<(Config, bool, Option<bool>)>> {
    let mut q=db.prepare("SELECT config,s.enabled,p.enabled FROM mcp_servers s LEFT JOIN project_mcp p ON s.name=p.name AND p.project=? ORDER BY s.name")?;
    q.query_map([project], |r| {
        Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?))
    })?
    .map(|row| {
        let (text, default, choice) = row?;
        Ok((
            serde_json::from_str(&text).map_err(|_| Error::Storage)?,
            default,
            choice,
        ))
    })
    .collect()
}

fn run(
    Request {
        project,
        folder,
        chat,
        op,
    }: Request,
) -> Result<Value> {
    let mut db = workspace::connection(&folders::data_dir()?)?;
    let tx = db.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    if workspace::effective_folder(&tx, project, chat)? != folder {
        return Err(Error::Stale);
    }
    match op {
        Operation::List => (),
        Operation::Discover => return Ok(import::discover().preview()),
        Operation::Set { action } => update(&tx, project, action)?,
        Operation::Remove { name, confirmed } => {
            if !confirmed || tx.execute("DELETE FROM mcp_servers WHERE name=?", [name])? != 1 {
                return Err(Error::Invalid);
            }
        }
        Operation::Save {
            mut config,
            source,
            hidden,
            confirmed,
            edit,
        } => {
            let old: Option<String> = tx
                .query_row(
                    "SELECT config FROM mcp_servers WHERE name=?",
                    [&config.name],
                    |r| r.get(0),
                )
                .optional()?;
            if edit != old.is_some() {
                return Err(Error::Duplicate);
            }
            if edit && source.is_some() {
                return Err(Error::Invalid);
            }
            let original = if let Some(source) = source {
                Some(
                    import::discover()
                        .get(&source, &config.name)
                        .ok_or(Error::Stale)?,
                )
            } else if let Some(text) = old {
                Some(serde_json::from_str(&text).map_err(|_| Error::Storage)?)
            } else {
                None
            };
            if !confirmed
                && (!hidden.is_empty() && !edit
                    || config.values.values().any(|v| reference(v).is_none()))
            {
                return Err(Error::Invalid);
            }
            for key in hidden {
                let base = original.as_ref().ok_or(Error::Invalid)?;
                if base.command != config.command
                    || base.args != config.args
                    || base.url != config.url
                {
                    return Err(Error::Invalid);
                }
                let value = base.values.get(&key).ok_or(Error::Invalid)?;
                config.values.insert(key, value.clone());
            }
            if !config.valid() || !config.public_fields_safe() {
                return Err(Error::Invalid);
            }
            let encoded = serde_json::to_string(&config).map_err(|_| Error::Invalid)?;
            if encoded.len() > 65536 {
                return Err(Error::Invalid);
            }
            tx.execute("INSERT INTO mcp_servers(name,config) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET config=excluded.config",params![config.name,encoded])?;
        }
    }
    let items = configs(&tx, project)?
        .into_iter()
        .map(|(config, everywhere, choice)| {
            let mut v = config.preview();
            v["everywhere"] = json!(everywhere);
            v["project"] = json!(choice);
            v["enabled"] = json!(choice.unwrap_or(everywhere));
            v
        })
        .collect();
    tx.commit()?;
    Ok(Value::Array(items))
}

pub async fn handle(Json(value): Json<Value>) -> Result<Json<Value>> {
    let request = serde_json::from_value(value).map_err(|_| Error::Invalid)?;
    tokio::task::spawn_blocking(move || run(request).map(Json))
        .await
        .map_err(|_| Error::Storage)?
}

pub use bridge::relay;
pub(crate) use private::{Private, cleanup};

pub fn redact(packet: &mut Value, secrets: &[String]) {
    match packet {
        Value::String(text) => {
            for secret in secrets {
                if !secret.is_empty() && text.contains(secret) {
                    *text = text.replace(secret, "[hidden]")
                }
            }
        }
        Value::Array(items) => {
            for v in items {
                redact(v, secrets)
            }
        }
        Value::Object(fields) => {
            for (key, v) in fields.iter_mut() {
                if !matches!(
                    key.as_str(),
                    "type"
                        | "subtype"
                        | "request_id"
                        | "id"
                        | "jsonrpc"
                        | "method"
                        | "status"
                        | "current_permission_mode"
                        | "apiProvider"
                        | "apiKeySource"
                ) || v.as_str().is_some_and(|s| {
                    secrets
                        .iter()
                        .any(|secret| secret.len() >= 6 && s.contains(secret))
                }) {
                    redact(v, secrets)
                }
            }
        }
        _ => (),
    }
}

#[derive(Default)]
pub struct Servers {
    configs: Vec<Config>,
    gates: Vec<bridge::Gate>,
    pub warnings: Vec<(String, &'static str)>,
    pub secrets: Vec<String>,
}

impl Servers {
    pub fn load(db: &Connection, project: i64, access: Access, brain: bool) -> Result<Self> {
        let mut servers = Self::default();
        if access != Access::Read && !brain {
            for (config, default, choice) in configs(db, project)? {
                if choice.unwrap_or(default) {
                    servers.configs.push(config)
                }
            }
        }
        Ok(servers)
    }
    pub fn prepare(&mut self, provider: Provider, folder: &str, control: &Control) {
        for mut c in std::mem::take(&mut self.configs) {
            if self.configs.len() >= 32 {
                self.warnings.push((c.name, "limit"));
                continue;
            }
            let name = c.name.clone();
            if !c.valid() || !c.resolve() {
                self.warnings.push((name, "variable"));
                continue;
            }
            if provider == Provider::Antigravity
                || provider != Provider::Claude && !c.url.is_empty()
            {
                self.warnings.push((name, "unsupported"));
                continue;
            }
            if !c.command.is_empty() {
                let path = std::path::Path::new(&c.command);
                let resolved = if path.is_absolute() {
                    path.is_file().then_some(path.to_owned())
                } else if path.components().count() == 1 {
                    env::var_os("PATH").and_then(|paths| {
                        crate::transport::find_in_path(&c.command, env::split_paths(&paths)).ok()
                    })
                } else {
                    None
                };
                let Some(path) = resolved.and_then(|p| p.into_os_string().into_string().ok())
                else {
                    self.warnings.push((name, "command"));
                    continue;
                };
                if crate::transport::validate(&path).is_err() {
                    self.warnings.push((name, "command"));
                    continue;
                }
                c.command = path;
            }
            for v in c.values.values() {
                self.secrets
                    .push(v.strip_prefix("Bearer ").unwrap_or(v).to_owned());
            }
            if provider == Provider::Claude {
                self.configs.push(c);
            } else if let Some((gate, relay)) = bridge::start(c, folder.into(), control.clone()) {
                self.gates.push(gate);
                self.configs.push(relay)
            } else {
                self.warnings.push((name, "failed"))
            }
        }
    }
    pub fn redactions(&self) -> Vec<String> {
        let mut secrets = self.secrets.clone();
        for config in &self.configs {
            if let Some(key) = config.values.get("BRAINCODE_RELAY_KEY") {
                secrets.push(key.clone())
            }
        }
        secrets
    }

    pub fn failures(&self) -> impl Iterator<Item = (String, &'static str)> {
        self.gates
            .iter()
            .filter(|g| g.failed.load(std::sync::atomic::Ordering::Acquire))
            .map(|g| (g.name.clone(), "failed"))
    }
    pub fn active(&self) -> bool {
        !self.configs.is_empty()
    }
    pub fn names(&self) -> Vec<String> {
        self.configs.iter().map(|c| c.name.clone()).collect()
    }
    pub fn claude(&self) -> Value {
        let mut servers = json!({});
        for c in &self.configs {
            servers[&c.name] = if c.url.is_empty() {
                json!({"type":"stdio","command":c.command,"args":c.args,"env":c.values})
            } else {
                json!({"type":"http","url":c.url,"headers":c.values})
            };
        }
        json!({"mcpServers":servers})
    }
    pub fn codex(&self) -> Value {
        let mut servers = json!({});
        for c in &self.configs {
            // Codex merges settings by name, so an imported server must not reuse the original name.
            servers[format!("braincode_{}", c.name)] =
                json!({"command":c.command,"args":c.args,"env":c.values,"required":false})
        }
        servers
    }
    pub fn acp(&self) -> Value {
        Value::Array(
            self.configs
                .iter()
                .map(|c| {
                    let env: Vec<_> = c
                        .values
                        .iter()
                        .map(|(name, value)| json!({"name":name,"value":value}))
                        .collect();
                    json!({"name":c.name,"command":c.command,"args":c.args,"env":env})
                })
                .collect(),
        )
    }
    pub fn fallback(&mut self) {
        for name in self.names() {
            self.warnings.push((name, "failed"))
        }
        self.configs.clear();
        self.gates.clear();
    }
}
