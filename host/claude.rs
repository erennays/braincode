use crate::{
    activity::{Access, Approval, Control, Reply, Steer, diff, inside, short},
    guard::Guard,
    transport::{self, Model, Models, Result, Transport, Turn},
    usage::{Report, Tokens},
};
use serde_json::{Value, json};
use std::fmt::Write;
use std::{
    sync::mpsc::RecvTimeoutError,
    time::{Duration, Instant},
};

fn uuid() -> Result<String> {
    let mut bytes = [0; 16];
    getrandom::fill(&mut bytes).map_err(|_| "protocol")?;
    bytes[6] = bytes[6] & 0x0f | 0x40;
    bytes[8] = bytes[8] & 0x3f | 0x80;
    let mut text = String::new();
    for (i, byte) in bytes.iter().enumerate() {
        if matches!(i, 4 | 6 | 8 | 10) {
            text.push('-');
        }
        let _ = write!(text, "{byte:02x}");
    }
    Ok(text)
}

fn claude_error(packet: &Value, fallback: &'static str) -> &'static str {
    let code = packet["error_code"]
        .as_str()
        .or_else(|| packet["code"].as_str())
        .or_else(|| packet["error"].as_str());
    match code {
        Some("context_length_exceeded" | "prompt_too_long") => "contextOverflow",
        Some("authentication_failed" | "unauthorized" | "invalid_token") => "subscriptionRequired",
        Some("network_error" | "connection_error" | "connection_failed") => "networkError",
        Some("model_not_found" | "model_unavailable") => "modelUnavailable",
        Some("unsupported" | "incompatible") => "incompatible",
        _ => fallback,
    }
}

pub fn command(path: Option<&str>) -> Result<Vec<String>> {
    transport::launcher(
        path,
        "claude",
        "BRAINCODE_CLAUDE",
        &[
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--replay-user-messages",
            "--no-session-persistence",
            "--safe-mode",
            "--restricted",
            "--strict-mcp-config",
        ],
    )
}

/// Restricted mode ignores saved allow rules, so every edit or command reaches `review`.
fn tools(access: Access) -> &'static [&'static str] {
    match access {
        Access::Read => &["--tools", "Read,Glob,Grep", "--permission-mode", "dontAsk"],
        _ => &[
            "--tools",
            "Read,Glob,Grep,Edit,Write,Bash,AskUserQuestion",
            "--permission-mode",
            "manual",
            "--permission-prompt-tool",
            "stdio",
        ],
    }
}

/// Describes a tool call as its kind, a short title and the content to review.
fn describe(name: &str, input: &Value, folder: &str) -> (&'static str, String, String) {
    let text = |key: &str| input[key].as_str().unwrap_or_default();
    let path = || short(folder, text("file_path")).to_owned();
    match name {
        "Bash" => ("command", text("command").into(), String::new()),
        "Edit" => (
            "edit",
            path(),
            (if input["replace_all"] == true {
                "replace_all\n"
            } else {
                ""
            })
            .to_owned()
                + &diff(text("old_string"), text("new_string")),
        ),
        "Write" => ("edit", path(), diff("", text("content"))),
        "Read" => ("read", path(), String::new()),
        "Glob" | "Grep" => ("search", text("pattern").into(), String::new()),
        _ => ("other", name.into(), String::new()),
    }
}

fn plain(content: &Value) -> String {
    match content {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts
            .iter()
            .filter_map(|p| p["text"].as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

/// The shell keeps its folder between commands and does not report it.
fn strays(command: &str, folder: &str) -> bool {
    let rest = [format!("cd {folder} && "), format!("cd \"{folder}\" && ")]
        .iter()
        .find_map(|start| command.strip_prefix(start.as_str()))
        .unwrap_or(command);
    // A lone dot also reads a script, but only as the first word of a command.
    rest.split([';', '&', '|', '\n', '(', '{'])
        .any(|part| part.trim_start().starts_with(". "))
        || rest
            .split(|c: char| !c.is_alphanumeric() && !matches!(c, '_' | '-' | '.' | '/'))
            .any(|word| matches!(word, "cd" | "chdir" | "pushd" | "popd" | "source" | "eval"))
}

fn method(account: &Value) -> Result<&'static str> {
    if account["loggedIn"] == false {
        return Err("subscriptionRequired");
    }
    match account["apiProvider"].as_str() {
        Some("bedrock" | "mantle") => Ok("Amazon Bedrock"),
        Some("vertex" | "vertexAi" | "google") => Ok("Google Cloud"),
        Some("anthropicAws") => Ok("Claude Platform on AWS"),
        Some("foundry") => Ok("Microsoft Foundry"),
        Some("firstParty") => {
            if account["apiKeySource"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s != "none")
                || account["authMethod"] == "api_key"
            {
                Ok("API key")
            } else if account["subscriptionType"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s != "none")
            {
                Ok("Subscription")
            } else if account["tokenSource"]
                .as_str()
                .is_some_and(|s| !s.is_empty() && s != "none")
            {
                Ok("Token")
            } else {
                Err("subscriptionRequired")
            }
        }
        Some(name) if !name.is_empty() => Ok("Other provider"),
        _ => Err("subscriptionRequired"),
    }
}

pub struct Client {
    pub method: &'static str,
    pub confirmed: bool,
    pub version: Option<String>,
    pub commands: Vec<crate::catalog::Command>,
    pub io: Transport,
    pub models: Models,
    pub report: Report,
    control: Control,
    folder: String,
    /// The shell of the agent may have left the project folder.
    strayed: bool,
    servers: Vec<String>,
    next: u64,
}

impl Client {
    pub fn connect(
        path: Option<&str>,
        folder: &str,
        control: Control,
        access: Access,
        servers: &mut crate::mcp::Servers,
    ) -> Result<Self> {
        let mut argv = command(path)?;
        if let Ok(dir) = crate::collection::root().and_then(|p| crate::folders::printable(&p)) {
            argv.extend(["--add-dir".into(), dir]);
        }
        argv.extend(tools(access).iter().map(|arg| arg.to_string()));
        let mut environment = std::collections::BTreeMap::new();
        let _private = if servers.active() {
            let private = crate::mcp::Private::create(&servers.claude()).ok_or("mcpIsolation")?;
            argv.retain(|flag| flag != "--safe-mode");
            argv.extend([
                "--setting-sources".into(),
                String::new(),
                "--mcp-config".into(),
                crate::folders::printable(&private.path).map_err(|_| "mcpIsolation")?,
            ]);
            for key in [
                "CLAUDE_CODE_DISABLE_CLAUDE_MDS",
                "CLAUDE_CODE_DISABLE_AUTO_MEMORY",
            ] {
                environment.insert(key.into(), "1".into());
            }
            Some(private)
        } else {
            None
        };
        let mut client = Self {
            servers: servers.names(),
            method: "",
            confirmed: false,
            version: None,
            commands: Vec::new(),
            io: Transport::configured(folder, &argv, &environment, servers.secrets.clone())?
                .track(&control),
            models: Models::default(),
            report: Report::default(),
            control,
            folder: folder.into(),
            strayed: false,
            next: 0,
        };
        let info = client
            .request(json!({"subtype":"initialize"}))
            .map_err(|e| {
                if servers.active() && e != "cancelled" {
                    "mcpIsolation"
                } else {
                    e
                }
            })?;
        if servers.active() {
            let result = client
                .request(json!({"subtype":"mcp_status"}))
                .map_err(|_| "mcpIsolation")?;
            let list = result["mcpServers"].as_array().ok_or("mcpIsolation")?;
            if list
                .iter()
                .any(|row| !client.servers.iter().any(|n| row["name"] == *n))
            {
                return Err("mcpIsolation");
            }
            for name in &client.servers {
                if !list
                    .iter()
                    .any(|row| row["name"] == *name && row["status"] == "connected")
                {
                    servers.warnings.push((name.clone(), "failed"));
                }
            }
        }
        client.version = transport::version(&info["version"]);
        if info["current_permission_mode"]
            != if access == Access::Read {
                "dontAsk"
            } else {
                "default"
            }
        {
            return Err("policyMismatch");
        }
        client.commands = crate::catalog::commands(&info["commands"]);
        client.method = method(&info["account"])?;
        client.confirmed = client.method == "Subscription";
        for item in info["models"]
            .as_array()
            .ok_or("protocol")?
            .iter()
            .take(256)
        {
            let Some(id) = item["value"]
                .as_str()
                .filter(|v| !v.is_empty() && v.len() <= 256)
            else {
                continue;
            };
            if client.models.choices.iter().any(|m| m.id == id) {
                continue;
            }
            let efforts = item["supportedEffortLevels"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|v| !v.is_empty() && v.len() <= 64)
                .take(32)
                .map(str::to_owned)
                .collect();
            client.models.choices.push(Model {
                id: id.into(),
                name: item["displayName"]
                    .as_str()
                    .unwrap_or(id)
                    .chars()
                    .take(100)
                    .collect(),
                efforts,
                default_effort: None,
                images: None,
            });
            if id == "default" {
                client.models.current = Some(id.into())
            }
        }
        Ok(client)
    }

    fn receive(&self) -> Result<Option<Value>> {
        match self.io.output.recv_timeout(Duration::from_millis(100)) {
            Ok(Ok(packet)) => Ok(Some(packet)),
            Ok(Err(error)) => Err(error),
            Err(RecvTimeoutError::Timeout) => Ok(None),
            Err(_) => Err("disconnected"),
        }
    }

    fn answer(&self, id: &Value, response: Value) -> Result<()> {
        self.io.send(json!({"type":"control_response","response":{
            "request_id":id,"subtype":"success","response":response}}))
    }

    fn deny(&self, id: &Value) -> Result<()> {
        self.answer(
            id,
            json!({"behavior":"deny","message":"The user declined this action."}),
        )
    }

    fn review(
        &mut self,
        packet: &Value,
        access: Access,
        guard: Option<&Guard>,
        reply: &mut Reply,
    ) -> Result<()> {
        let (id, request) = (&packet["request_id"], &packet["request"]);
        if request["subtype"] != "can_use_tool" {
            return self.io.send(
                json!({"type":"control_response","response":{"request_id":id,
                    "subtype":"error","error":"Request denied"}}),
            );
        }
        let input = &request["input"];
        let name = request["tool_name"].as_str().unwrap_or_default();
        let mcp = name
            .strip_prefix("mcp__")
            .and_then(|s| s.split_once("__"))
            .filter(|(server, tool)| {
                !tool.is_empty() && guard.is_none() && self.servers.iter().any(|s| s == server)
            });
        if access == Access::Read
            || self.control.cancelled()
            || mcp.is_none()
                && !matches!(name, "Bash" | "Edit" | "Write" | "Read" | "Glob" | "Grep")
        {
            return self.deny(id);
        }
        let (kind, title, detail) = if let Some((server, tool)) = mcp {
            ("other", format!("{server} · {tool}"), input.to_string())
        } else {
            describe(name, input, &self.folder)
        };
        let verdict = guard.and_then(|guard| match kind {
            "edit" => guard.edit(input["file_path"].as_str()),
            "command" => guard.refuses(&title, None).then_some(false),
            _ => None,
        });
        if verdict == Some(false) {
            reply.end(
                request["tool_use_id"].as_str().unwrap_or_default(),
                "blocked",
            );
            return self.answer(
                id,
                json!({"behavior":"deny","message":guard.map(Guard::notice)}),
            );
        }
        if access == Access::Edit
            && kind == "edit"
            && if guard.is_some() {
                verdict == Some(true)
            } else {
                input["file_path"]
                    .as_str()
                    .is_some_and(|path| inside(&self.folder, path))
            }
        {
            return self.answer(id, json!({"behavior":"allow","updatedInput":input}));
        }
        self.strayed |= kind == "command" && strays(&title, &self.folder);
        let (title, detail) = if kind == "command" {
            (self.folder.clone(), title)
        } else if detail.is_empty() {
            // Reads outside the project carry their target in the full path or folder.
            (title, input.to_string())
        } else {
            (title, detail)
        };
        let reason = [&input["description"], &request["decision_reason"]];
        let reason: Vec<_> = reason.into_iter().filter_map(Value::as_str).collect();
        if self.control.ask(Approval {
            id: 0,
            kind,
            title,
            detail,
            reason: (!reason.is_empty()).then(|| reason.join("\n")),
            repeats: kind == "command" && !self.strayed,
            token: json!({"id":id,"input":input,"step":request["tool_use_id"]}),
        }) {
            Ok(())
        } else {
            self.deny(id)
        }
    }

    fn send(&mut self, request: Value) -> Result<()> {
        self.next += 1;
        self.io.send(
            json!({"type":"control_request","request_id":self.next.to_string(),"request":request}),
        )
    }

    fn request(&mut self, request: Value) -> Result<Value> {
        if self.control.cancelled() {
            return Err("cancelled");
        }
        self.send(request)?;
        let id = self.next.to_string();
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(20) {
            if self.control.cancelled() {
                return Err("cancelled");
            }
            let Some(packet) = self.receive()? else {
                continue;
            };
            if packet["type"] == "control_request" {
                self.review(&packet, Access::Read, None, &mut Reply::default())?;
            }
            if packet["type"] == "control_response" && packet["response"]["request_id"] == id {
                return if packet["response"]["subtype"] == "success" {
                    Ok(packet["response"]["response"].clone())
                } else {
                    Err(claude_error(&packet["response"], "protocol"))
                };
            }
        }
        Err("timeout")
    }

    pub fn prompt(
        &mut self,
        turn: &Turn,
        reply: &mut Reply,
        mut progress: impl FnMut(&Reply) -> bool,
    ) -> Result<()> {
        if !self.confirmed {
            return Err("billingRequired");
        }
        if turn.model != self.models.current.as_deref() {
            self.request(json!({"subtype":"set_model","model":turn.model}))
                .map_err(|error| {
                    if error == "protocol" {
                        "modelUnavailable"
                    } else {
                        error
                    }
                })?;
            self.models.current = turn.model.map(str::to_owned);
        }
        // Flag settings belong to this CLI process, not the user's saved preferences.
        self.request(
            json!({"subtype":"apply_flag_settings","settings":{"effortLevel":turn.effort}}),
        )?;
        if self.control.cancelled() {
            return Err("cancelled");
        }
        let mut content: Vec<_> = turn
            .files
            .iter()
            .map(|f| {
                json!({"type":"image","source":{"type":"base64","media_type":f.mime,"data":f.data}})
            })
            .collect();
        if !turn.body.is_empty() {
            content.push(json!({"type":"text","text":turn.body}));
        }
        self.io.send(
            json!({"type":"user","session_id":"","parent_tool_use_id":null,
          "message":{"role":"user","content":content}}),
        )?;
        let mut start = Instant::now();
        let mut last = start;
        let mut cancelling = None;
        let mut steers: Vec<(String, Steer)> = Vec::new();
        let mut done: Option<Instant> = None;
        let mut earlier: Option<Tokens> = None;
        loop {
            if start.elapsed() > Duration::from_secs(1800) {
                return Err("timeout");
            }
            if self.control.cancelled() {
                if cancelling.is_none() {
                    self.control.refuse_all();
                    self.send(json!({"subtype":"interrupt"}))?;
                    cancelling = Some(Instant::now());
                }
                if self
                    .control
                    .force
                    .load(std::sync::atomic::Ordering::Relaxed)
                    || cancelling.is_some_and(|t| t.elapsed() > Duration::from_secs(2))
                {
                    return Err("cancelled");
                }
            }
            if last.elapsed() >= Duration::from_millis(250) {
                if !progress(reply) {
                    return Err("interrupted");
                }
                last = Instant::now();
                if self.control.needs_input() || !self.control.waiting().is_empty() {
                    start = last;
                }
            }
            for answer in self.control.submissions() {
                let mut input = answer.token["input"].clone();
                input["answers"] = answer.answers.clone();
                self.answer(
                    &answer.token["id"],
                    json!({"behavior":"allow","updatedInput":input}),
                )?;
                answer.record(reply);
                if !progress(reply) {
                    return Err("interrupted");
                }
            }
            for (token, allow) in self.control.answers() {
                if allow {
                    self.answer(
                        &token["id"],
                        json!({"behavior":"allow","updatedInput":token["input"]}),
                    )?;
                } else {
                    reply.end(token["step"].as_str().unwrap_or_default(), "declined");
                    self.deny(&token["id"])?;
                }
            }
            // The CLI starts another turn for a message that arrived too late for this one. Without
            // any sign of that, the message goes back to the queue.
            if done.is_some_and(|at| at.elapsed() > Duration::from_secs(20)) {
                for (uuid, _) in &steers {
                    self.request(json!({"subtype":"cancel_async_message","message_uuid":uuid}))?;
                }
                return Ok(());
            }
            if done.is_none() && cancelling.is_none() {
                for steer in self.control.steers() {
                    let uuid = uuid()?;
                    self.io.send(json!({"type":"user","session_id":"","parent_tool_use_id":null,
                        "uuid":uuid,"message":{"role":"user","content":[{"type":"text","text":steer.body}]}}))?;
                    steers.push((uuid, steer));
                }
            }
            let Some(packet) = self.receive()? else {
                continue;
            };
            done = done.map(|_| Instant::now());
            if packet["type"] == "control_request" {
                let request = &packet["request"];
                if turn.access != Access::Read
                    && request["subtype"] == "can_use_tool"
                    && request["tool_name"] == "AskUserQuestion"
                    && self.control.question(
                        json!({"id":packet["request_id"],"input":request["input"]}),
                        &request["input"]["questions"],
                    )
                {
                    continue;
                }
                self.review(&packet, turn.access, turn.guard, reply)?;
                continue;
            }
            if packet["type"] == "control_cancel_request" {
                self.control
                    .withdraw(|token| token["id"] == packet["request_id"]);
                continue;
            }
            if !packet["parent_tool_use_id"].is_null() {
                continue;
            }
            if let Some(id) = packet["session_id"].as_str().filter(|s| !s.is_empty()) {
                self.report.session = Some(crate::history::session("claude", id));
            }
            match packet["type"].as_str() {
                Some("rate_limit_event") if self.method == "Subscription" => {
                    self.report.claude(&packet["rate_limit_info"])
                }
                Some("stream_event")
                    if packet["event"]["type"] == "content_block_start"
                        && packet["event"]["content_block"]["type"] == "text" =>
                {
                    reply.section();
                }
                Some("stream_event")
                    if packet["event"]["type"] == "content_block_delta"
                        && packet["event"]["delta"]["type"] == "text_delta" =>
                {
                    let chunk = packet["event"]["delta"]["text"]
                        .as_str()
                        .ok_or("protocol")?;
                    reply.append(chunk)?;
                }
                Some("assistant") => {
                    for block in packet["message"]["content"]
                        .as_array()
                        .into_iter()
                        .flatten()
                    {
                        if block["type"] == "tool_use"
                            && let (Some(id), Some(name)) =
                                (block["id"].as_str(), block["name"].as_str())
                        {
                            let (kind, title, detail) =
                                describe(name, &block["input"], &self.folder);
                            self.strayed |= kind == "command" && strays(&title, &self.folder);
                            reply.begin(id, kind, &title, &detail);
                        }
                    }
                }
                Some("user") if packet["isReplay"] == true => {
                    if let Some(index) = steers.iter().position(|(id, _)| packet["uuid"] == **id) {
                        self.control.join(&steers.remove(index).1, reply);
                        done = None;
                    }
                }
                Some("user") => {
                    for block in packet["message"]["content"]
                        .as_array()
                        .into_iter()
                        .flatten()
                    {
                        if block["type"] == "tool_result"
                            && let Some(id) = block["tool_use_id"].as_str()
                        {
                            let failed = block["is_error"] == true;
                            if failed || reply.is(id, "command") {
                                reply.output(id, &plain(&block["content"]));
                            }
                            reply.end(id, if failed { "failed" } else { "done" });
                        }
                    }
                }
                Some("result") => {
                    self.report.cost_usd = packet["total_cost_usd"].as_f64().filter(|v| *v >= 0.0);
                    if packet["usage"].is_object() {
                        let count = |key: &str| packet["usage"][key].as_u64().unwrap_or_default();
                        let cached = count("cache_read_input_tokens");
                        let tokens = Tokens {
                            writes: packet["usage"]["cache_creation_input_tokens"].as_u64(),
                            hour: packet["usage"]["cache_creation"]["ephemeral_1h_input_tokens"]
                                .as_u64()
                                .or_else(|| {
                                    (count("cache_creation_input_tokens") == 0).then_some(0)
                                }),
                            input: count("input_tokens")
                                + count("cache_creation_input_tokens")
                                + cached,
                            cached,
                            output: count("output_tokens"),
                            reasoning: None,
                            processed: packet["usage"]["total_tokens"].as_u64(),
                            partial: packet["usage"]["input_tokens"].as_u64().is_none()
                                || packet["usage"]["output_tokens"].as_u64().is_none(),
                        };
                        // Each result counts only its own turn.
                        self.report.tokens = Some(match earlier {
                            None => tokens,
                            Some(first) => Tokens {
                                writes: first.writes.zip(tokens.writes).map(|(a, b)| a + b),
                                hour: first.hour.zip(tokens.hour).map(|(a, b)| a + b),
                                input: first.input + tokens.input,
                                cached: first.cached + tokens.cached,
                                output: first.output + tokens.output,
                                reasoning: None,
                                processed: first
                                    .processed
                                    .zip(tokens.processed)
                                    .map(|(a, b)| a + b),
                                partial: first.partial || tokens.partial,
                            },
                        });
                        earlier = self.report.tokens;
                    }
                    let success = packet["subtype"] == "success" && packet["is_error"] != true;
                    // The result repeats only the last text block, so streamed text wins.
                    if success
                        && reply.text.is_empty()
                        && let Some(answer) = packet["result"].as_str().filter(|s| !s.is_empty())
                    {
                        reply.append(answer)?;
                    }
                    if cancelling.is_some() {
                        return Err("cancelled");
                    }
                    if success && !steers.is_empty() {
                        if done.is_none() {
                            done = Some(Instant::now());
                            continue;
                        }
                        // A second turn ran without naming the message that started it.
                        if let [(_, steer)] = &steers[..] {
                            self.control.join(steer, reply);
                        } else {
                            self.control.doubt();
                        }
                    }
                    return if success {
                        Ok(())
                    } else if self.report.rejected() {
                        Err("quota")
                    } else {
                        Err(claude_error(&packet, "interrupted"))
                    };
                }
                _ => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shell_that_left_the_project_is_noticed() {
        for text in [
            "cd web",
            "make && cd ..",
            "(pushd x)",
            ". env.sh",
            "cd /p && cd web",
        ] {
            assert!(strays(text, "/p"), "{text}");
        }
        for text in ["make test", "cd /p && make", "cat abcd.cd ./a", "ls ."] {
            assert!(!strays(text, "/p"), "{text}");
        }
    }
}
