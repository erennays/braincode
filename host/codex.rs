use crate::transport::{self, MAX_REPLY, Model, Models, Result, Transport};
use serde_json::{Value, json};
use std::{
    env,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::RecvTimeoutError,
    },
    time::{Duration, Instant},
};

pub fn command() -> Result<Vec<String>> {
    let mut argv = if env::var_os("BRAINCODE_CODEX").is_some() {
        transport::command("BRAINCODE_CODEX").map_err(|_| "invalidCodex")?
    } else {
        let path = env::var_os("PATH").ok_or("missingCodex")?;
        let executable = env::split_paths(&path)
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join(if cfg!(windows) { "codex.exe" } else { "codex" }))
            .find(|file| file.is_file())
            .ok_or("missingCodex")?;
        vec![
            executable
                .into_os_string()
                .into_string()
                .map_err(|_| "invalidCodex")?,
        ]
    };
    argv.push("app-server".into());
    Ok(argv)
}

pub struct Client {
    pub io: Transport,
    pub models: Models,
    cancel: Arc<AtomicBool>,
    next: u64,
    thread: String,
}

impl Client {
    pub fn connect(folder: &str, cancel: Arc<AtomicBool>) -> Result<Self> {
        let mut client = Self {
            io: Transport::launch(folder, &command()?)?,
            models: Models::default(),
            cancel,
            next: 0,
            thread: String::new(),
        };
        client.call("initialize",json!({
            "clientInfo":{"name":"braincode","title":"BrainCode","version":env!("CARGO_PKG_VERSION")},
            "capabilities":{"experimentalApi":false}
        }))?;
        client.io.send(json!({"method":"initialized"}))?;
        client.check_account()?;
        client.list_models()?;
        let result = client.call(
            "thread/start",
            json!({
                "cwd":folder,"approvalPolicy":"never","sandbox":"read-only","ephemeral":true,
                "modelProvider":"openai"
            }),
        )?;
        if result["sandbox"]["type"] != "readOnly"
            || result["sandbox"]
                .get("networkAccess")
                .is_some_and(|v| v != false)
            || result["approvalPolicy"] != "never"
            || result["modelProvider"] != "openai"
        {
            return Err("policyMismatch");
        }
        client.thread = result["thread"]["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("protocol")?
            .into();
        if let Some(model) = result["model"].as_str()
            && client.models.choices.iter().any(|m| m.id == model)
        {
            client.models.current = Some(model.to_owned());
        }
        Ok(client)
    }

    fn check_account(&mut self) -> Result<()> {
        let account = self.call("account/read", json!({"refreshToken":false}))?;
        match account["account"]["type"].as_str() {
            Some("chatgpt") => Ok(()),
            None => Err("codexLogin"),
            _ => Err("accountUnsupported"),
        }
    }

    fn list_models(&mut self) -> Result<()> {
        let mut cursor = Value::Null;
        for _ in 0..10 {
            let page = self.call(
                "model/list",
                json!({"cursor":cursor,"limit":100,"includeHidden":false}),
            )?;
            for item in page["data"].as_array().ok_or("protocol")? {
                let Some(id) = item["model"]
                    .as_str()
                    .filter(|v| !v.is_empty() && v.len() <= 256)
                else {
                    continue;
                };
                if item["hidden"] == true || self.models.choices.iter().any(|m| m.id == id) {
                    continue;
                }
                let efforts: Vec<_> = item["supportedReasoningEfforts"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|e| e["reasoningEffort"].as_str())
                    .filter(|v| !v.is_empty() && v.len() <= 64)
                    .take(32)
                    .map(str::to_owned)
                    .collect();
                let default_effort = item["defaultReasoningEffort"]
                    .as_str()
                    .filter(|v| efforts.iter().any(|s| s == v))
                    .map(str::to_owned);
                if item["isDefault"] == true || self.models.current.is_none() {
                    self.models.current = Some(id.into());
                }
                self.models.choices.push(Model {
                    id: id.into(),
                    name: item["displayName"]
                        .as_str()
                        .unwrap_or(id)
                        .chars()
                        .take(100)
                        .collect(),
                    efforts,
                    default_effort,
                });
                if self.models.choices.len() >= 256 {
                    return Ok(());
                }
            }
            let Some(next) = page["nextCursor"].as_str().filter(|s| !s.is_empty()) else {
                break;
            };
            cursor = Value::String(next.to_owned());
        }
        self.models
            .current
            .as_ref()
            .map(|_| ())
            .ok_or("modelUnavailable")
    }

    fn send(&mut self, method: &str, params: Value) -> Result<()> {
        self.next += 1;
        self.io
            .send(json!({"method":method,"params":params,"id":self.next}))
    }

    fn receive(&self) -> Result<Option<Value>> {
        let packet = match self.io.output.recv_timeout(Duration::from_millis(100)) {
            Ok(packet) => packet,
            Err(RecvTimeoutError::Timeout) => return Ok(None),
            Err(_) => return Err("disconnected"),
        };
        if packet.get("id").is_some() && packet.get("method").is_some() {
            let id = &packet["id"];
            let reply = match packet["method"].as_str() {
                Some(
                    "item/commandExecution/requestApproval" | "item/fileChange/requestApproval",
                ) => json!({"id":id,"result":{"decision":"decline"}}),
                _ => json!({"id":id,"error":{"code":-32601,"message":"Method not supported"}}),
            };
            self.io.send(reply)?;
            return Ok(None);
        }
        Ok(Some(packet))
    }

    fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        if self.cancel.load(Ordering::Relaxed) {
            return Err("cancelled");
        }
        self.send(method, params)?;
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(20) {
            if self.cancel.load(Ordering::Relaxed) {
                return Err("cancelled");
            }
            if let Some(packet) = self.receive()?
                && packet["id"] == self.next
            {
                return packet.get("result").cloned().ok_or("protocol");
            }
        }
        Err("timeout")
    }

    pub fn prompt(
        &mut self,
        body: &str,
        model: Option<&str>,
        effort: Option<&str>,
        mut progress: impl FnMut(&str) -> bool,
    ) -> Result<()> {
        self.check_account()?;
        let model = model.ok_or("modelUnavailable")?;
        let mut params = json!({"threadId":self.thread,"input":[{"type":"text","text":body}],
            "model":model, "approvalPolicy":"never","sandboxPolicy":{"type":"readOnly","networkAccess":false}});
        if let Some(effort) = effort {
            params["effort"] = json!(effort);
        }
        let result = self.call("turn/start", params)?;
        let turn = result["turn"]["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("protocol")?;
        self.models.current = Some(model.into());
        let mut text = String::new();
        let mut item = String::new();
        let mut offset = 0;
        let start = Instant::now();
        let mut last = start;
        let mut cancelling = None;
        loop {
            if start.elapsed() > Duration::from_secs(1800) {
                return Err("timeout");
            }
            if self.cancel.load(Ordering::Relaxed) {
                if cancelling.is_none() {
                    self.send(
                        "turn/interrupt",
                        json!({"threadId":self.thread,"turnId":turn}),
                    )?;
                    cancelling = Some(Instant::now());
                }
                if cancelling.is_some_and(|t| t.elapsed() > Duration::from_secs(2)) {
                    return Err("cancelled");
                }
            }
            if last.elapsed() >= Duration::from_millis(250) {
                if !progress(&text) {
                    return Err("interrupted");
                }
                last = Instant::now();
            }
            let Some(packet) = self.receive()? else {
                continue;
            };
            let p = &packet["params"];
            if p["threadId"] != self.thread {
                continue;
            }
            let (id, chunk, replace) = match packet["method"].as_str() {
                Some("turn/completed") if p["turn"]["id"] == turn => {
                    if !progress(&text) {
                        return Err("interrupted");
                    }
                    if cancelling.is_some() {
                        return Err("cancelled");
                    }
                    return match p["turn"]["status"].as_str() {
                        Some("completed") => Ok(()),
                        Some("interrupted") => Err("cancelled"),
                        _ => Err("interrupted"),
                    };
                }
                _ if p["turnId"] != turn => continue,
                Some("item/agentMessage/delta") => (&p["itemId"], &p["delta"], false),
                Some("item/completed") if p["item"]["type"] == "agentMessage" => {
                    (&p["item"]["id"], &p["item"]["text"], true)
                }
                _ => continue,
            };
            let id = id.as_str().ok_or("protocol")?;
            if id != item {
                if !text.is_empty() {
                    text.push_str("\n\n");
                }
                offset = text.len();
                item = id.to_owned();
            }
            if replace {
                text.truncate(offset);
            }
            let chunk = chunk.as_str().ok_or("protocol")?;
            if text.len() + chunk.len() > MAX_REPLY {
                return Err("tooLarge");
            }
            text.push_str(chunk);
        }
    }
}
