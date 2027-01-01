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
    #[serde(skip)]
    pub writes: Option<u64>,
    #[serde(skip)]
    pub hour: Option<u64>,
    pub input: u64,
    pub cached: u64,
    pub output: u64,
    pub reasoning: Option<u64>,
    pub processed: Option<u64>,
    pub partial: bool,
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
    pub session: Option<String>,
    pub limits: Vec<Limit>,
    pub tokens: Option<Tokens>,
    pub cost_usd: Option<f64>,
}

impl Limit {
    fn exhausted(&self) -> bool {
        self.status.as_deref() == Some("rejected") || self.used.is_some_and(|v| v >= 100.0)
    }

    fn scope(&self, provider: &str) -> Option<&str> {
        match provider {
            "codex" => self
                .key
                .split_once('/')
                .map(|(id, _)| id)
                .filter(|id| *id != "codex"),
            "claude" => self.key.strip_prefix("seven_day_"),
            _ => None,
        }
    }
}

impl Report {
    pub fn rejected(&self) -> bool {
        self.limits
            .iter()
            .any(|l| l.status.as_deref() == Some("rejected"))
    }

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
        let kind = match info["rateLimitType"].as_str() {
            Some(kind) => kind,
            None if info["status"] == "rejected" => "unknown",
            _ => return,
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
        if let Some(key) = &self.session {
            db.execute("INSERT OR IGNORE INTO native_session VALUES(?)", [key])?;
        }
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
        if self.tokens.is_some() || self.cost_usd.is_some() {
            let tokens = self.tokens.unwrap_or_default();
            db.execute(
                "INSERT INTO agent_usage(message,provider,model,input,cached,output,reasoning,processed,partial,cost_usd,profile,writes,hour,conversation)
                VALUES((SELECT id FROM messages WHERE id=?),?,?,?,?,?,?,?,?,?,(SELECT profile FROM agent_replies WHERE message=?),?,?,(SELECT chat FROM messages WHERE id=?))",
                params![
                    message,
                    provider.split(':').next(),
                    model,
                    tokens.input as i64,
                    tokens.cached as i64,
                    tokens.output as i64,
                    tokens.reasoning.and_then(|n| i64::try_from(n).ok()),
                    tokens.processed.and_then(|n| i64::try_from(n).ok()),
                    tokens.partial || self.tokens.is_none(),
                    self.cost_usd,message,tokens.writes.map(|n| n as i64),tokens.hour.map(|n| n as i64),message
                ],
            )?;
        }
        Ok(())
    }
}

#[derive(Deserialize)]
pub struct Request {
    #[serde(default)]
    refresh: bool,
    #[serde(default)]
    agy: bool,
    #[serde(default)]
    native: bool,
    #[serde(default)]
    catalog: bool,
    days: u32,
    chat: Option<i64>,
}

#[derive(Serialize)]
pub struct Window {
    quota: String,
    scope: Option<String>,
    provider: String,
    #[serde(flatten)]
    limit: Limit,
    updated: i64,
}

#[derive(Serialize)]
struct Total {
    name: Option<String>,
    profile: Option<String>,
    provider: String,
    model: Option<String>,
    cost_usd: Option<f64>,
    turns: i64,
    #[serde(flatten)]
    tokens: Tokens,
}

#[derive(Serialize)]
pub struct Summary {
    computer: Option<String>,
    catalog: Vec<(String, String)>,
    limits: Vec<Window>,
    models: Vec<Total>,
    daily: Vec<Day>,
    today: String,
    chat: Conversation,
}

#[derive(Serialize)]
struct Conversation {
    #[serde(flatten)]
    tokens: Tokens,
    turns: i64,
    reported: i64,
    priced: i64,
    cost_usd: Option<f64>,
}

pub fn windows(db: &Connection) -> Result<Vec<Window>> {
    reported_windows(db, false)
}

fn reported_windows(db: &Connection, include_expired: bool) -> Result<Vec<Window>> {
    db.prepare(
        "SELECT provider,key,name,minutes,used,resets,status,updated FROM agent_limits
            WHERE ? OR (provider!='antigravity' AND (resets IS NULL OR resets > unixepoch())) ORDER BY provider,minutes,key",
    )?
    .query_map([include_expired], |r| {
        let quota: String = r.get(0)?;
        let provider = quota.split(':').next().unwrap_or_default().to_owned();
        let limit = Limit {
            key: r.get(1)?,
            name: r.get(2)?,
            minutes: r.get(3)?,
            used: r.get(4)?,
            resets: r.get::<_, Option<i64>>(5)?.filter(|v| *v <= 253402300799),
            status: r.get(6)?,
        };
        Ok(Window {
            quota,
            scope: limit.scope(&provider).map(str::to_owned),
            provider,
            limit,
            updated: r.get(7)?,
        })
    })?
    .collect::<rusqlite::Result<_>>()
    .map_err(Error::from)
}

pub fn exhausted(db: &Connection, provider: &str, model: Option<&str>) -> Result<bool> {
    Ok(capacity(&windows(db)?, provider, model).is_none())
}

fn applying<'a>(
    windows: &'a [Window],
    source: &'a str,
    model: Option<&'a str>,
) -> impl Iterator<Item = &'a Window> {
    windows.iter().filter(move |w| {
        w.quota == source
            && w.scope.as_ref().is_none_or(|scope| {
                model.is_some_and(|m| {
                    m.eq_ignore_ascii_case(scope)
                        || (w.provider == "claude"
                            && m.split('-').any(|part| part.eq_ignore_ascii_case(scope)))
                })
            })
    })
}

/// When every reached limit has reset. Unknown or distant times give nothing to wait for.
pub fn renewal(db: &Connection, source: &str, model: Option<&str>) -> Result<Option<i64>> {
    let windows = windows(db)?;
    let now: i64 = db.query_row("SELECT unixepoch()", [], |r| r.get(0))?;
    let resets = applying(&windows, source, model)
        .filter(|w| w.limit.exhausted())
        .map(|w| w.limit.resets)
        .collect::<Option<Vec<_>>>();
    Ok(resets
        .and_then(|all| all.into_iter().max())
        .filter(|at| *at <= now + 86_400))
}

// None excludes a blocked source. Some(None) keeps an unreported allowance unknown.
pub fn capacity(windows: &[Window], source: &str, model: Option<&str>) -> Option<Option<f64>> {
    let mut remaining: Option<f64> = None;
    let mut unknown = false;
    for w in applying(windows, source, model) {
        if w.limit.exhausted() {
            return None;
        }
        if let Some(used) = w.limit.used {
            remaining = Some(remaining.unwrap_or(100.).min(100. - used));
        } else {
            unknown = true
        }
    }
    Some(if unknown { None } else { remaining })
}

#[derive(Serialize)]
struct Day {
    conversation: Option<String>,
    model: Option<String>,
    writes: Option<i64>,
    hour: Option<i64>,
    provider: String,
    processed: i64,
    partial: bool,
    date: String,
    input: i64,
    cached: i64,
    output: i64,
    turns: i64,
    priced: i64,
    cost_usd: Option<f64>,
}

fn daily(db: &Connection, since: i64, native: bool) -> Result<Vec<Day>> {
    db.prepare(
        "SELECT date(created,'unixepoch','localtime'),sum(input),sum(cached),sum(output),
         count(*),count(cost_usd),sum(cost_usd),provider,sum(coalesce(processed,input+output)),max(partial),
         model,sum(writes),sum(hour),cast(conversation as text) FROM (
         SELECT provider,model,created,input,cached,writes,hour,output,conversation,processed,partial,cost_usd FROM agent_usage WHERE created>?1
         UNION ALL SELECT * FROM outside_usage WHERE NOT ?2 AND created>?1)
         GROUP BY 1,provider,model,conversation,cost_usd IS NULL,writes IS NULL,hour IS NULL,partial ORDER BY 1,provider",
    )?
    .query_map(params![since,native], |r| {
        Ok(Day { model:r.get(10)?,writes:r.get(11)?,hour:r.get(12)?,conversation:r.get(13)?,
            date: r.get(0)?,
            provider: r.get(7)?,
            processed: r.get(8)?,
            partial: r.get(9)?,
            input: r.get(1)?,
            cached: r.get(2)?,
            output: r.get(3)?,
            turns: r.get(4)?,
            priced: r.get(5)?,
            cost_usd: r.get(6)?,
        })
    })?
    .collect::<rusqlite::Result<_>>()
    .map_err(Error::from)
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
            reasoning: r.get::<_, Option<i64>>(n + 3)?.map(|n| n.max(0) as u64),
            processed: r.get::<_, Option<i64>>(n + 4)?.map(|n| n.max(0) as u64),
            partial: r.get(n + 5)?,
            ..Default::default()
        })
    };
    let limits = reported_windows(db, true)?;
    let since: i64 = db.query_row("SELECT unixepoch()-?*86400", [request.days], |r| r.get(0))?;
    let models = db
        .prepare(
            "SELECT provider,model,count(*),sum(input),sum(cached),sum(output),sum(reasoning),
            sum(coalesce(processed,input+output)),max(partial),profile,(SELECT name FROM profiles WHERE id=substr(profile,1,instr(profile||'@','@')-1)),sum(cost_usd) FROM agent_usage
            WHERE created > ? GROUP BY provider,model,profile
            ORDER BY sum(input)+sum(output) DESC LIMIT 100",
        )?
        .query_map([since], |r| {
            Ok(Total {name:r.get(10)?,
                cost_usd: r.get(11)?,
                profile: r.get(9)?,
                provider: r.get(0)?,
                model: r.get(1)?,
                turns: r.get(2)?,
                tokens: tokens(r, 3)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let chat = db.query_row(
        "SELECT coalesce(sum(input),0),coalesce(sum(cached),0),coalesce(sum(output),0),
         sum(reasoning),sum(coalesce(processed,input+output)),coalesce(max(partial),0),
         count(*),count(u.id),count(cost_usd),sum(cost_usd)
         FROM messages m JOIN agent_replies a ON a.message=m.id
         LEFT JOIN agent_usage u ON m.id=u.message WHERE m.chat=? AND a.status!='running'
         AND m.id > coalesce((SELECT inherited_through FROM branches WHERE chat=m.chat),0)",
        [request.chat],
        |r| {
            let mut totals = tokens(r, 0)?;
            let turns = r.get::<_, i64>(6)?;
            let reported = r.get::<_, i64>(7)?;
            totals.partial |= turns > reported;
            Ok(Conversation {
                tokens: totals,
                turns,
                reported,
                priced: r.get(8)?,
                cost_usd: r.get(9)?,
            })
        },
    )?;
    Ok(Summary {
        computer: crate::computer_name(),
        catalog: if request.catalog {
            db.prepare("SELECT provider,model FROM agent_usage WHERE model IS NOT NULL UNION SELECT provider,model FROM outside_usage WHERE model IS NOT NULL")?
              .query_map([],|r|Ok((r.get(0)?,r.get(1)?)))?.collect::<rusqlite::Result<_>>()?
        } else {
            vec![]
        },
        limits,
        models,
        daily: daily(db, since, request.native)?,
        today: db.query_row("SELECT date('now','localtime')", [], |r| r.get(0))?,
        chat,
    })
}

// The CLI exposes account quota groups, not a mapping from a model ID to a group.
// Keep these display-only so an exhausted group never blocks unrelated models.
fn antigravity(db: &Connection, folder: &std::path::Path) -> Option<Report> {
    use std::process::{Command, Stdio};
    let args =
        crate::transport::provider_command("agy", "BRAINCODE_ANTIGRAVITY", &["usage", "--json"])
            .ok()?;
    let mut command = Command::new(&args[0]);
    command
        .args(&args[1..])
        .current_dir(folder)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x08000000);
    let raw = crate::git::capture(command, 6).ok()?;
    let value: Value = serde_json::from_str(&raw).ok()?;
    let quota = [
        &value,
        &value["quota"],
        &value["command"],
        &value["command"]["quota"],
        &value["structured_output"],
    ]
    .into_iter()
    .find_map(|v| v["groups"].as_array())?;
    let mut report = Report::default();
    for group in quota {
        let Some(name) = group["name"].as_str().filter(|s| s.len() <= 100) else {
            continue;
        };
        for bucket in group["buckets"].as_array().into_iter().flatten() {
            if bucket["disabled"] == true {
                continue;
            }
            let id = bucket["id"]
                .as_str()
                .or_else(|| bucket["name"].as_str())
                .unwrap_or_default();
            let window = bucket["window"].as_str().unwrap_or(id);
            let minutes = if window.ends_with("5h") {
                Some(300)
            } else if window.ends_with("weekly") || window == "7d" {
                Some(10080)
            } else {
                None
            };
            let resets = bucket["reset_time"].as_str().and_then(|v| {
                db.query_row("SELECT unixepoch(?)", [v], |r| r.get::<_, i64>(0))
                    .ok()
            });
            let used = bucket["remaining_fraction"]
                .as_f64()
                .filter(|v| (0.0..=1.0).contains(v))
                .map(|v| 100. * (1. - v));
            let remaining = bucket["remaining_amount"].as_u64();
            if used.is_none() && remaining.is_none() {
                continue;
            }
            report.limit(Limit {
                key: format!("{name}/{id}"),
                name: Some(remaining.map_or_else(|| name.to_owned(), |n| format!("{name} · {n}"))),
                used,
                resets,
                minutes,
                status: None,
            });
        }
    }
    Some(report)
}

pub async fn handle(Json(request): Json<Request>) -> Result<Json<Summary>> {
    tokio::task::spawn_blocking(move || {
        let folder = folders::data_dir()?;
        let db = workspace::connection(&folder)?;
        if request.agy
            && let Some(report) = antigravity(&db, &folder)
        {
            report.save(&db, "antigravity", None, None)?;
        }
        if request.refresh
            && let Some(path) = folder.to_str()
            && let Ok(report) = crate::codex::Client::limits(path)
        {
            report.save(&db, "codex", None, None)?;
        }
        summarize(&db, &request).map(Json)
    })
    .await
    .map_err(|_| Error::Storage)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn expired_and_unrelated_windows_do_not_pause_other_models() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("usage.sql")).unwrap();
        db.execute_batch(
            "INSERT INTO agent_limits(provider,key,used,resets,status) VALUES
            ('codex','codex/secondary',100,unixepoch()-1,NULL),
            ('claude','seven_day_opus',NULL,unixepoch()+60,'rejected'),
            ('claude','five_hour',85,unixepoch()+30,'allowed_warning');",
        )
        .unwrap();
        assert!(!exhausted(&db, "codex", None).unwrap());
        assert!(!exhausted(&db, "claude", Some("claude-sonnet")).unwrap());
        assert!(exhausted(&db, "claude", Some("claude-opus-1")).unwrap());
        assert_eq!(windows(&db).unwrap().len(), 2);
        assert_eq!(reported_windows(&db, true).unwrap().len(), 3);
    }

    #[test]
    fn daily_totals_split_at_local_midnight_and_preserve_missing_prices() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("usage.sql")).unwrap();
        db.execute_batch(
            "CREATE TABLE messages(id INTEGER PRIMARY KEY);
             ALTER TABLE agent_usage ADD COLUMN writes INTEGER;
             ALTER TABLE agent_usage ADD COLUMN hour INTEGER;
             ALTER TABLE agent_usage ADD COLUMN conversation INTEGER;
             ALTER TABLE agent_usage ADD COLUMN cost_usd REAL;
             ALTER TABLE agent_usage ADD COLUMN processed INTEGER;
             ALTER TABLE agent_usage ADD COLUMN partial INTEGER DEFAULT 0;
             INSERT INTO agent_usage(provider,input,cached,output,created,cost_usd) VALUES
             ('codex',20,10,3,unixepoch('2025-01-15 23:59:59','utc'),NULL),
             ('codex',40,12,5,unixepoch('2025-01-16 00:00:00','utc'),0.25),
             ('claude',10,3,2,unixepoch('2025-01-16 00:00:01','utc'),NULL);",
        )
        .unwrap();
        db.execute_batch(include_str!("history.sql")).unwrap();
        let days = daily(&db, 0, false).unwrap();
        assert_eq!(days.len(), 3);
        assert_eq!(days[0].date, "2025-01-15");
        assert_eq!(days[0].cost_usd, None);
        assert_eq!(days[1].provider, "claude");
        assert_eq!(days[1].cost_usd, None);
        let d = &days[2];
        assert_eq!(d.provider, "codex");
        assert_eq!(d.processed, 45);
        assert_eq!((d.input, d.cached, d.output), (40, 12, 5));
        assert_eq!((d.turns, d.priced, d.cost_usd), (1, 1, Some(0.25)));
    }

    #[test]
    fn tightest_window_or_unknown() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(include_str!("usage.sql")).unwrap();
        db.execute_batch(
            "INSERT INTO agent_limits(provider,key,used,status) VALUES
        ('codex','codex/primary',20,NULL),('codex','codex/secondary',70,NULL),
        ('claude','five_hour',1,'rejected');",
        )
        .unwrap();
        let limits = windows(&db).unwrap();
        assert_eq!(capacity(&limits, "codex", None), Some(Some(30.0)));
        assert_eq!(capacity(&limits, "claude", None), None);
        assert_eq!(capacity(&limits, "acp", None), Some(None));
    }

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
