use super::{Config, Fields, Value, env, json};
use std::{fs::File, io::Read, path::PathBuf};

#[derive(Default)]
pub(super) struct Sources {
    items: Vec<(&'static str, Config)>,
    skipped: usize,
}
impl Sources {
    fn add(&mut self, source: &'static str, config: Option<Config>) {
        if let Some(c) = config.filter(|c| c.valid() && c.public_fields_safe()) {
            self.items.push((source, c))
        } else {
            self.skipped += 1;
        }
    }
    pub fn preview(&self) -> Value {
        let items: Vec<_> = self
            .items
            .iter()
            .map(|(source, c)| {
                let mut row = c.preview();
                row["source"] = json!(source);
                row
            })
            .collect();
        json!({"items":items,"skipped":self.skipped})
    }
    pub fn get(self, source: &str, name: &str) -> Option<Config> {
        self.items
            .into_iter()
            .find(|(s, c)| *s == source && c.name == name)
            .map(|(_, c)| c)
    }
}

fn parse(name: &str, v: &Value) -> Option<Config> {
    let string = |k: &str| v[k].as_str().unwrap_or_default().to_owned();
    let mut c = Config {
        name: name.into(),
        command: string("command"),
        url: string("url"),
        ..Default::default()
    };
    if v.get("args").is_some() {
        c.args = serde_json::from_value(v["args"].clone()).ok()?
    }
    let http = !c.url.is_empty();
    if v.get("type").is_some() && v["type"] != if http { "http" } else { "stdio" } {
        return None;
    }
    for k in if http {
        &["headers", "http_headers"][..]
    } else {
        &["env"]
    } {
        if !v[*k].is_null() {
            c.values
                .extend(serde_json::from_value::<Fields>(v[*k].clone()).ok()?)
        }
    }
    if http {
        if let Some(key) = v["bearer_token_env_var"].as_str() {
            c.values
                .insert("Authorization".into(), format!("Bearer ${{{key}}}"));
        }
        if let Some(headers) = v["env_http_headers"].as_object() {
            for (header, key) in headers {
                c.values
                    .insert(header.clone(), format!("${{{}}}", key.as_str()?));
            }
        }
    } else if let Some(names) = v["env_vars"].as_array() {
        for name in names {
            let key = name.as_str()?;
            c.values.insert(key.into(), format!("${{{key}}}"));
        }
    }
    Some(c)
}

// Accept only the string, array and table forms used by Codex MCP settings.
// Unsupported syntax skips a server instead of silently dropping its credentials.
fn split(line: &str, delimiter: char) -> Option<Vec<&str>> {
    let mut parts = Vec::new();
    let mut quote = None;
    let mut escaped = false;
    let mut start = 0;
    for (i, ch) in line.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        if let Some(q) = quote {
            if ch == q {
                quote = None
            } else if q == '"' && ch == '\\' {
                escaped = true
            }
        } else if matches!(ch, '"' | '\'') {
            quote = Some(ch)
        } else if ch == delimiter {
            parts.push(line[start..i].trim());
            start = i + 1
        } else if ch == '#' {
            parts.push(line[start..i].trim());
            return Some(parts);
        }
    }
    parts.push(line[start..].trim());
    quote.is_none().then_some(parts)
}
fn unquote(s: &str) -> Option<String> {
    if s.starts_with('"') {
        serde_json::from_str(s).ok()
    } else {
        Some(s.strip_prefix('\'')?.strip_suffix('\'')?.into())
    }
}
fn key(s: &str) -> String {
    unquote(s).unwrap_or_else(|| s.to_owned())
}
fn value(s: &str) -> Option<Value> {
    if let Some(body) = s.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
        return split(body, ',')?
            .into_iter()
            .filter(|p| !p.is_empty())
            .map(|p| unquote(p).map(Value::String))
            .collect::<Option<Vec<_>>>()
            .map(Value::Array);
    }
    if let Some(body) = s.strip_prefix('{').and_then(|s| s.strip_suffix('}')) {
        let mut map = json!({});
        for entry in split(body, ',')?.into_iter().filter(|p| !p.is_empty()) {
            let (k, v) = entry.split_once('=')?;
            map[key(k.trim())] = Value::String(unquote(v.trim())?);
        }
        return Some(map);
    }
    unquote(s).map(Value::String)
}
fn codex(text: &str, out: &mut Sources) {
    let mut servers = std::collections::BTreeMap::new();
    let mut table = None;
    let mut lines = text.lines();
    while let Some(raw) = lines.next() {
        let line = raw.trim();
        if line.starts_with('[') {
            table = line
                .split('#')
                .next()
                .unwrap_or_default()
                .trim()
                .strip_prefix("[mcp_servers.")
                .and_then(|s| s.strip_suffix(']'))
                .map(|s| s.split_once('.').unwrap_or((s, "")));
            continue;
        }
        let Some((name, section)) = table else {
            continue;
        };
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let server = servers.entry(key(name)).or_insert_with(|| json!({}));
        let Some((k, v)) = line.split_once('=') else {
            server["invalid"] = json!(true);
            continue;
        };
        let k = key(k.trim());
        if section.is_empty()
            && !matches!(
                k.as_str(),
                "command"
                    | "args"
                    | "url"
                    | "env"
                    | "http_headers"
                    | "env_http_headers"
                    | "bearer_token_env_var"
                    | "env_vars"
            )
        {
            continue;
        }
        let clean = |s: &str| split(s, '\0').map(|v| v[0].to_owned()).unwrap_or_default();
        let mut content = clean(v);
        if content.starts_with('[') {
            while !content.ends_with(']') {
                let Some(next) = lines.next() else { break };
                content.push_str(&clean(next));
            }
        }
        let Some(v) = value(&content) else {
            server["invalid"] = json!(true);
            continue;
        };
        if section.is_empty() {
            server[k] = v
        } else if matches!(section, "env" | "http_headers" | "env_http_headers") {
            if !server[section].is_null() && !server[section].is_object() {
                server["invalid"] = json!(true);
                continue;
            }
            server[section][k] = v;
        }
    }
    for (name, v) in servers {
        out.add(
            "Codex",
            if v["invalid"] == true {
                None
            } else {
                parse(&name, &v)
            },
        )
    }
}

pub(super) fn discover() -> Sources {
    let mut out = Sources::default();
    let Some(home) = env::home_dir() else {
        return out;
    };
    let claude = env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.clone())
        .join(".claude.json");
    let toml = env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".codex"))
        .join("config.toml");
    for (path, is_json) in [(claude, true), (toml, false)] {
        let Ok(file) = File::open(path) else { continue };
        let mut text = String::new();
        if file.take(2_000_001).read_to_string(&mut text).is_err() || text.len() > 2_000_000 {
            out.skipped += 1;
            continue;
        }
        if is_json {
            let Ok(v) = serde_json::from_str::<Value>(&text) else {
                out.skipped += 1;
                continue;
            };
            if let Some(servers) = v["mcpServers"].as_object() {
                for (name, server) in servers {
                    out.add("Claude", parse(name, server))
                }
            }
        } else {
            codex(&text, &mut out)
        }
    }
    out
}
