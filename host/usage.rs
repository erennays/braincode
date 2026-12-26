use crate::{
    folders,
    workspace::{self, Error, Result},
};
use axum::Json;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// `input` includes cached tokens for every provider.
#[derive(Default, Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Tokens {
    pub input: u64,
    pub cached: u64,
    pub output: u64,
}

/// One subscription window, as the provider last reported it.
#[derive(Default, Clone, Debug, PartialEq, Serialize)]
pub struct Limit {
    pub key: String,
    pub name: Option<String>,
    pub minutes: Option<i64>,
    /// Percent of the window. Some providers send it only near the limit.
    pub used: Option<f64>,
    pub resets: Option<i64>,
    pub status: Option<String>,
}

/// What an agent reported since the host last saved it.
#[derive(Default)]
pub struct Report {
    pub limits: Vec<Limit>,
    pub tokens: Option<Tokens>,
}

impl Report {
    pub fn limit(&mut self, limit: Limit) {
        self.limits.retain(|old| old.key != limit.key);
        if self.limits.len() < 32 {
            self.limits.push(limit);
        }
    }

    /// Missing windows in a snapshot mean "no news", not "no limit".
    pub fn codex(&mut self, snapshot: &Value) {
        let id = snapshot["limitId"].as_str().unwrap_or("codex");
        for slot in ["primary", "secondary"] {
            let window = &snapshot[slot];
            let Some(used) = window["usedPercent"].as_f64() else {
                continue;
            };
            self.limit(Limit {
                key: format!("{id}/{slot}"),
                name: snapshot["limitName"].as_str().map(str::to_owned),
                minutes: window["windowDurationMins"].as_i64(),
                used: Some(used),
                resets: window["resetsAt"].as_i64(),
                status: None,
            });
        }
    }

    pub fn claude(&mut self, info: &Value) {
        let Some(kind) = info["rateLimitType"].as_str() else {
            return;
        };
        self.limit(Limit {
            key: kind.into(),
            name: None,
            minutes: match kind {
                "five_hour" => Some(300),
                kind if kind.starts_with("seven_day") => Some(10_080),
                _ => None,
            },
            used: info["utilization"].as_f64().map(|part| part * 100.0),
            resets: info["resetsAt"].as_i64(),
            status: info["status"].as_str().map(str::to_owned),
        });
    }

    pub fn save(
        &self,
        db: &Connection,
        provider: &str,
        message: Option<i64>,
        model: Option<&str>,
    ) -> Result<()> {
        for limit in &self.limits {
            db.execute(
                "INSERT OR REPLACE INTO agent_limits(provider,key,name,minutes,used,resets,status)
                VALUES(?,?,?,?,?,?,?)",
                params![
                    provider,
                    limit.key,
                    limit.name,
                    limit.minutes,
                    limit.used,
                    limit.resets,
                    limit.status
                ],
            )?;
        }
        if let Some(tokens) = self.tokens {
            db.execute(
                "INSERT INTO agent_usage(message,provider,model,input,cached,output)
                VALUES((SELECT id FROM messages WHERE id=?),?,?,?,?,?)",
                params![
                    message,
                    provider,
                    model,
                    tokens.input as i64,
                    tokens.cached as i64,
                    tokens.output as i64
                ],
            )?;
        }
        Ok(())
    }
}

#[derive(Deserialize)]
pub struct Request {
    days: u32,
    chat: Option<i64>,
}

#[derive(Serialize)]
struct Window {
    provider: String,
    #[serde(flatten)]
    limit: Limit,
    updated: i64,
}

#[derive(Serialize)]
struct Total {
    provider: String,
    model: Option<String>,
    turns: i64,
    #[serde(flatten)]
    tokens: Tokens,
}

#[derive(Serialize)]
pub struct Summary {
    limits: Vec<Window>,
    models: Vec<Total>,
    chat: Tokens,
}

fn summarize(db: &Connection, request: &Request) -> Result<Summary> {
    if !(1..=365).contains(&request.days) {
        return Err(Error::Invalid);
    }
    let count = |r: &rusqlite::Row, n| r.get::<_, i64>(n).map(|v| v.max(0) as u64);
    let tokens = |r: &rusqlite::Row, n| {
        Ok::<_, rusqlite::Error>(Tokens {
            input: count(r, n)?,
            cached: count(r, n + 1)?,
            output: count(r, n + 2)?,
        })
    };
    // A window that has reset says nothing about current use.
    let limits = db
        .prepare(
            "SELECT provider,key,name,minutes,used,resets,status,updated FROM agent_limits
            WHERE resets IS NULL OR resets > unixepoch() ORDER BY provider,minutes,key",
        )?
        .query_map([], |r| {
            Ok(Window {
                provider: r.get(0)?,
                limit: Limit {
                    key: r.get(1)?,
                    name: r.get(2)?,
                    minutes: r.get(3)?,
                    used: r.get(4)?,
                    resets: r.get(5)?,
                    status: r.get(6)?,
                },
                updated: r.get(7)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let models = db
        .prepare(
            "SELECT provider,model,count(*),sum(input),sum(cached),sum(output) FROM agent_usage
            WHERE created > unixepoch()-?*86400 GROUP BY provider,model
            ORDER BY sum(input)+sum(output) DESC LIMIT 100",
        )?
        .query_map([request.days], |r| {
            Ok(Total {
                provider: r.get(0)?,
                model: r.get(1)?,
                turns: r.get(2)?,
                tokens: tokens(r, 3)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let chat = db.query_row(
        "SELECT coalesce(sum(input),0),coalesce(sum(cached),0),coalesce(sum(output),0)
        FROM agent_usage u JOIN messages m ON m.id=u.message WHERE m.chat=?",
        [request.chat],
        |r| tokens(r, 0),
    )?;
    Ok(Summary {
        limits,
        models,
        chat,
    })
}

pub async fn handle(Json(request): Json<Request>) -> Result<Json<Summary>> {
    tokio::task::spawn_blocking(move || {
        summarize(&workspace::connection(&folders::data_dir()?)?, &request).map(Json)
    })
    .await
    .map_err(|_| Error::Storage)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_sparse_update_keeps_the_other_window() {
        let mut report = Report::default();
        report.codex(&json!({"limitId":"codex",
            "primary":{"usedPercent":10,"windowDurationMins":300,"resetsAt":5},
            "secondary":{"usedPercent":40,"windowDurationMins":10080,"resetsAt":9}}));
        report.codex(&json!({"primary":{"usedPercent":12,"windowDurationMins":300,"resetsAt":5},"secondary":null}));
        let used: Vec<_> = report.limits.iter().map(|l| (&*l.key, l.used)).collect();
        assert_eq!(
            used,
            [
                ("codex/secondary", Some(40.0)),
                ("codex/primary", Some(12.0))
            ]
        );
    }
}
