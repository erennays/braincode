use crate::{
    agent, terminal,
    workspace::{Error, Result},
};
use axum::{Json, extract::State};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
pub struct Request {
    project: i64,
}

pub async fn list(
    State((agents, terminals, owner, reader)): State<(agent::Pool, terminal::Pool, u16, u16)>,
    Json(request): Json<Request>,
) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "linux")]
        {
            let mut roots = agents.processes(request.project)?;
            roots.extend(terminals.processes(request.project)?);
            Ok(Json(json!(scan(roots, [owner, reader]))))
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = (agents, terminals, owner, reader, request.project);
            Ok(Json(json!("unsupported")))
        }
    })
    .await
    .map_err(|_| Error::Terminal)?
}

#[cfg(target_os = "linux")]
fn scan(
    roots: Vec<(u32, &'static str)>,
    excluded: [u16; 2],
) -> std::collections::BTreeMap<u16, &'static str> {
    use std::{
        collections::{BTreeMap, HashMap, HashSet},
        fs,
    };
    let mut found = BTreeMap::new();
    if roots.is_empty() {
        return found;
    }
    let mut listeners = HashMap::new();
    for file in ["/proc/net/tcp", "/proc/net/tcp6"] {
        let Ok(table) = fs::read_to_string(file) else {
            continue;
        };
        for line in table.lines().skip(1) {
            let fields: Vec<_> = line.split_ascii_whitespace().take(10).collect();
            if fields.len() != 10 || fields[3] != "0A" {
                continue;
            }
            let Some((ip, hex)) = fields[1].split_once(':') else {
                continue;
            };
            if !matches!(
                ip,
                "00000000"
                    | "0100007F"
                    | "00000000000000000000000000000000"
                    | "00000000000000000000000001000000"
                    | "0000000000000000FFFF00000100007F"
            ) {
                continue;
            }
            if let Ok(port) = u16::from_str_radix(hex, 16)
                && !excluded.contains(&port)
            {
                listeners.insert(format!("socket:[{}]", fields[9]), port);
            }
        }
    }
    // Only traverse the host's own live trees. Each thread can have its own children.
    let mut pending: Vec<_> = roots
        .into_iter()
        .map(|(pid, kind)| (pid, kind, std::process::id()))
        .collect();
    let mut visited = HashSet::new();
    while let Some((pid, kind, parent)) = pending.pop() {
        if !visited.insert(pid) {
            continue;
        }
        let base = format!("/proc/{pid}");
        let Ok(stat) = fs::read_to_string(format!("{base}/stat")) else {
            continue;
        };
        if stat
            .rsplit_once(')')
            .and_then(|(_, s)| s.split_whitespace().nth(1)?.parse::<u32>().ok())
            != Some(parent)
        {
            continue;
        }
        for task in fs::read_dir(format!("{base}/task"))
            .into_iter()
            .flatten()
            .flatten()
        {
            if let Ok(children) = fs::read_to_string(task.path().join("children")) {
                pending.extend(
                    children
                        .split_whitespace()
                        .filter_map(|id| Some((id.parse::<u32>().ok()?, kind, pid))),
                );
            }
        }
        for entry in fs::read_dir(format!("{base}/fd"))
            .into_iter()
            .flatten()
            .flatten()
        {
            if let Ok(link) = fs::read_link(entry.path())
                && let Some(port) = link.to_str().and_then(|name| listeners.get(name))
            {
                found.insert(*port, kind);
            }
        }
    }
    found
}
