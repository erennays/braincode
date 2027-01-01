use crate::{
    activity::{Access, Approval, Control, Reply, diff, inside, short},
    guard::Guard,
    transport::{self, Model, Models, Result, Transport, Turn},
};
use serde_json::{Value, json};
use std::{
    sync::mpsc::RecvTimeoutError,
    time::{Duration, Instant},
};

pub fn command(path: Option<&str>) -> Result<Vec<String>> {
    transport::launcher(path, "", "BRAINCODE_ACP", &[])
}

pub fn antigravity(path: Option<&str>) -> Result<Vec<String>> {
    transport::launcher(path, "agy", "BRAINCODE_ANTIGRAVITY", &["acp", "--sandbox"])
}

pub fn copilot(path: Option<&str>, access: Access) -> Result<Vec<String>> {
    let args: &[&str] = match access {
        Access::Read => &[
            "--acp",
            "--disable-builtin-mcps",
            "--deny-tool",
            "write",
            "shell",
            "--available-tools",
            "view",
            "grep",
            "glob",
        ],
        _ => &["--acp"],
    };
    transport::launcher(path, "copilot", "BRAINCODE_COPILOT", args)
}

/// Reads the reviewable parts of a tool call: every path it names and its content.
fn details(call: &Value, folder: &str) -> (Vec<String>, String) {
    let mut paths = Vec::new();
    let mut detail = String::new();
    let mut add = |path: &str| {
        if !paths.iter().any(|p| p == path) {
            paths.push(path.to_owned());
        }
    };
    if kind(call) == "edit" {
        let input = &call["rawInput"];
        for key in [
            "path",
            "file_path",
            "filePath",
            "TargetFile",
            "destination",
            "move_path",
            "movePath",
        ] {
            if let Some(path) = input[key].as_str() {
                add(path);
            }
        }
        for key in ["patch", "input"] {
            if let Some(patch) = input[key].as_str() {
                for line in patch.lines() {
                    for prefix in [
                        "*** Add File: ",
                        "*** Update File: ",
                        "*** Delete File: ",
                        "*** Move to: ",
                    ] {
                        if let Some(path) = line.strip_prefix(prefix) {
                            add(path.trim());
                        }
                    }
                }
            }
        }
    }
    for location in call["locations"].as_array().into_iter().flatten() {
        add(location["path"].as_str().unwrap_or_default());
    }
    for item in call["content"].as_array().into_iter().flatten() {
        if item["type"] == "diff" {
            let path = item["path"].as_str().unwrap_or_default();
            add(path);
            detail += short(folder, path);
            detail.push('\n');
            detail += &diff(
                item["oldText"].as_str().unwrap_or_default(),
                item["newText"].as_str().unwrap_or_default(),
            );
        } else if let Some(text) = item["content"]["text"].as_str() {
            detail += text;
            detail.push('\n');
        }
    }
    (paths, detail)
}

fn kind(call: &Value) -> &'static str {
    match call["kind"].as_str() {
        Some("read") => "read",
        Some("edit" | "delete" | "move") => "edit",
        Some("search" | "fetch") => "search",
        Some("execute") => "command",
        _ => "other",
    }
}

fn option(request: &Value, kind: &str) -> Option<String> {
    request["options"]
        .as_array()?
        .iter()
        .find(|o| o["kind"] == kind)?["optionId"]
        .as_str()
        .map(str::to_owned)
}

fn outcome(id: &Value, option: &Value) -> Value {
    let outcome = if option.is_string() {
        json!({"outcome":"selected","optionId":option})
    } else {
        json!({"outcome":"cancelled"})
    };
    json!({"jsonrpc":"2.0","id":id,"result":{"outcome":outcome}})
}

fn select<'a>(result: &'a Value, field: &str, name: &str) -> Option<&'a Value> {
    result["configOptions"]
        .as_array()?
        .iter()
        .find(|o| o[field] == name && o["type"] == "select")
}

fn options(values: &[Value], choices: &mut Vec<Model>) {
    for item in values {
        if choices.len() >= 256 {
            break;
        }
        if let Some(group) = item["options"].as_array() {
            for entry in group.iter().take(256 - choices.len()) {
                add_model(entry, choices);
            }
        } else {
            add_model(item, choices);
        }
    }
}

fn add_model(item: &Value, choices: &mut Vec<Model>) {
    if let Some(id) = item["value"]
        .as_str()
        .filter(|v| !v.is_empty() && v.len() <= 256)
    {
        let name = item["name"].as_str().unwrap_or(id);
        choices.push(Model {
            id: id.into(),
            efforts: vec![],
            default_effort: None,
            name: versioned(id, name).chars().take(100).collect(),
            images: None,
        });
    }
}

/// Antigravity names Gemini models without the version that their ID carries.
fn versioned(id: &str, name: &str) -> String {
    let version: Vec<_> = id
        .strip_prefix("gemini-")
        .unwrap_or_default()
        .split('-')
        .take_while(|part| {
            (1..=4).contains(&part.len()) && part.chars().all(|c| c.is_ascii_digit() || c == '.')
        })
        .collect();
    match name.strip_prefix("Gemini ") {
        Some(rest) if !version.is_empty() && !rest.starts_with(|c: char| c.is_ascii_digit()) => {
            format!("Gemini {} {rest}", version.join("."))
        }
        _ => name.into(),
    }
}

#[test]
fn gemini_names_carry_the_version_from_their_id() {
    for (id, name, shown) in [
        ("gemini-4-neon", "Gemini Neon", "Gemini 4 Neon"),
        ("gemini-3-5-pro", "Gemini Pro", "Gemini 3.5 Pro"),
        ("gemini-4-neon", "Gemini 4 Neon", "Gemini 4 Neon"),
        ("gemini-helium", "Gemini Helium", "Gemini Helium"),
        (
            "gemini-pro-orchestrator",
            "Orchestrator (Carbon)",
            "Orchestrator (Carbon)",
        ),
        ("claude-opus-5-5", "Claude Opus 5.5", "Claude Opus 5.5"),
    ] {
        assert_eq!(versioned(id, name), shown);
    }
}

impl Models {
    fn read(result: &Value) -> Self {
        let mut models = Self::default();
        if let Some(config) = select(result, "category", "model") {
            models.key = config["id"].as_str().map(str::to_owned);
            if let Some(values) = config["options"].as_array() {
                options(values, &mut models.choices);
            }
            models.current = config["currentValue"]
                .as_str()
                .filter(|v| models.choices.iter().any(|m| m.id == *v))
                .map(str::to_owned);
        }
        // ACP reports levels for the selected model only. They refresh after a switch.
        if let Some(config) = select(result, "category", "thought_level")
            && let Some(values) = config["options"].as_array()
            && let Some(model) = models
                .choices
                .iter_mut()
                .find(|m| Some(&m.id) == models.current.as_ref())
        {
            let mut levels = Vec::new();
            options(values, &mut levels);
            model.efforts = levels.into_iter().take(32).map(|l| l.id).collect();
            model.default_effort = config["currentValue"].as_str().map(str::to_owned);
            models.effort_key = config["id"].as_str().map(str::to_owned);
        }
        models
    }

    fn effort_is(&self, effort: &str) -> bool {
        self.choices.iter().any(|m| {
            Some(&m.id) == self.current.as_ref() && m.default_effort.as_deref() == Some(effort)
        })
    }
}

const PLAN: &str = "https://agentclientprotocol.com/protocol/session-modes#plan";
const AGENT: &str = "https://agentclientprotocol.com/protocol/session-modes#agent";

fn confirmed_mode(result: &Value, mode: &str) -> bool {
    select(result, "id", "mode").is_some_and(|o| o["currentValue"] == mode)
        && select(result, "id", "allow_all").is_some_and(|o| o["currentValue"] == "off")
}

fn offers_plan_mode(result: &Value) -> bool {
    let has_plan = select(result, "id", "mode")
        .and_then(|o| o["options"].as_array())
        .is_some_and(|values| {
            values.iter().any(|entry| {
                entry["value"] == PLAN
                    || entry["options"]
                        .as_array()
                        .is_some_and(|group| group.iter().any(|sub| sub["value"] == PLAN))
            })
        });
    has_plan && select(result, "id", "allow_all").is_some_and(|o| o["currentValue"] == "off")
}

pub struct Client {
    pub version: Option<String>,
    pub commands: Vec<crate::catalog::Command>,
    pending: Option<Result<Value>>,
    planning: bool,
    pub plan_supported: bool,
    pub io: Transport,
    next: u64,
    session: String,
    pub resumable: bool,
    pub async_questions: bool,
    pub models: Models,
    control: Control,
    folder: String,
    access: Access,
    guard: Option<Guard>,
    pub images: bool,
    pub context: Option<crate::transport::ContextWindow>,
}

impl Client {
    /// `required` names an option and the value that keeps the agent asking before it acts.
    pub fn connect(
        folder: &str,
        control: Control,
        argv: &[String],
        required: Option<(&str, &str)>,
        resume: Option<&str>,
        servers: &crate::mcp::Servers,
    ) -> Result<Self> {
        let io = Transport::launch(folder, argv, servers)?.track(&control);
        let mut client = Self {
            version: None,
            commands: Vec::new(),
            io,
            pending: None,
            planning: false,
            plan_supported: false,
            next: 0,
            session: String::new(),
            resumable: false,
            async_questions: false,
            models: Models::default(),
            control,
            folder: folder.into(),
            access: Access::Read,
            guard: None,
            images: false,
            context: None,
        };
        let mut scratch = Reply::default();
        let hello = client.call(
            "initialize",
            json!({
                "protocolVersion": 1, "clientCapabilities": {},
                "clientInfo": { "name":"braincode", "version":env!("CARGO_PKG_VERSION") }
            }),
            &mut scratch,
            |_| true,
        )?;
        client.version = transport::version(&hello["agentInfo"]["version"]);
        if hello["protocolVersion"] != 1 {
            return Err("incompatible");
        }
        client.images = hello["agentCapabilities"]["promptCapabilities"]["image"] == true;
        client.async_questions =
            hello["agentCapabilities"]["_meta"]["braincode"]["asyncQuestions"] == true;
        client.resumable = hello["agentCapabilities"]["loadSession"] == true;
        let session = if let Some(id) = resume {
            if !client.resumable {
                return Err("incompatible");
            }
            client.session = id.into();
            client.call(
                "session/load",
                json!({"sessionId":id,"cwd":folder,"mcpServers":servers.acp()}),
                &mut scratch,
                |_| true,
            )?
        } else {
            let session = client.call(
                "session/new",
                json!({"cwd":folder,"mcpServers":servers.acp()}),
                &mut scratch,
                |_| true,
            )?;
            client.session = session["sessionId"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or("protocol")?
                .into();
            session
        };
        if let Some((id, value)) = required
            && select(&session, "id", id).is_none_or(|o| o["currentValue"] != value)
        {
            return Err("policyMismatch");
        }
        client.models = Models::read(&session);
        client.plan_supported = offers_plan_mode(&session);
        Ok(client)
    }

    pub fn recovery_id(&self) -> Option<&str> {
        (self.resumable && !self.async_questions && self.session.len() <= 1024)
            .then_some(&self.session)
    }

    // Command lists may arrive immediately after the session response.
    pub fn refresh_commands(&mut self) {
        if self.pending.is_some() {
            return;
        }
        for frame in self.io.output.try_iter().take(8) {
            if let Ok(packet) = &frame {
                let params = &packet["params"];
                if packet["method"] == "session/update"
                    && packet.get("id").is_none()
                    && params["sessionId"] == self.session
                    && params["update"]["sessionUpdate"] == "available_commands_update"
                {
                    self.commands =
                        crate::catalog::commands(&params["update"]["availableCommands"]);
                    continue;
                }
            }
            self.pending = Some(frame);
            break;
        }
    }

    fn call(
        &mut self,
        method: &str,
        params: Value,
        reply: &mut Reply,
        mut progress: impl FnMut(&Reply) -> bool,
    ) -> Result<Value> {
        self.next += 1;
        self.io
            .send(json!({"jsonrpc":"2.0","id":self.next,"method":method,"params":params}))?;
        let prompt = method == "session/prompt";
        let timeout = Duration::from_secs(if prompt { 1800 } else { 30 });
        let mut started = Instant::now();
        let mut last = Instant::now();
        let mut cancelling = None;
        loop {
            if started.elapsed() > timeout {
                return Err("timeout");
            }
            if self.control.cancelled() {
                if !prompt
                    || self
                        .control
                        .force
                        .load(std::sync::atomic::Ordering::Relaxed)
                    || cancelling.is_some_and(|t: Instant| t.elapsed() > Duration::from_secs(2))
                {
                    return Err("cancelled");
                }
                if cancelling.is_none() {
                    self.control.refuse_all();
                    self.io.send(json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":self.session}}))?;
                    cancelling = Some(Instant::now());
                }
            }
            if last.elapsed() >= Duration::from_millis(250) {
                if !progress(reply) {
                    return Err("interrupted");
                }
                last = Instant::now();
                if self.control.needs_input() || !self.control.waiting().is_empty() {
                    started = last;
                }
            }
            for answer in self.control.submissions() {
                if !self.control.cancelled() {
                    self.io.send(json!({"jsonrpc":"2.0","id":answer.token["id"],"result":{"answers":answer.answers}}))?;
                    answer.record(reply);
                    if !progress(reply) {
                        return Err("interrupted");
                    }
                }
            }
            for (token, allow) in self.control.answers() {
                if !allow {
                    reply.end(token["step"].as_str().unwrap_or_default(), "declined");
                }
                let answer = if self.control.cancelled() {
                    &Value::Null
                } else if allow {
                    &token["allow"]
                } else {
                    &token["reject"]
                };
                self.io.send(outcome(&token["id"], answer))?;
            }
            let packet = match self
                .pending
                .take()
                .map(Ok)
                .unwrap_or_else(|| self.io.output.recv_timeout(Duration::from_millis(100)))
            {
                Ok(Ok(packet)) => packet,
                Ok(Err(error)) => return Err(error),
                Err(RecvTimeoutError::Timeout) => continue,
                Err(_) => return Err("disconnected"),
            };
            if packet["jsonrpc"] != "2.0" {
                return Err("protocol");
            }
            let params = &packet["params"];
            match packet["method"].as_str() {
                Some(name) if packet.get("id").is_some() => {
                    let id = &packet["id"];
                    if name == "_braincode/askAsync" && self.async_questions {
                        if !prompt
                            || params["sessionId"] != self.session
                            || params["promptId"] != self.next
                            || !(id.is_string() || id.is_number())
                            || !self.control.question(
                                json!({"id":id, "asynchronous":true}),
                                &params["questions"],
                            )
                        {
                            self.io.send(json!({"jsonrpc":"2.0","id":id,"error":{"code":-32602,"message":"Invalid question"}}))?;
                        }
                    } else if name == "session/request_permission" {
                        self.review(id, params, prompt, reply)?;
                    } else {
                        self.io.send(json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Method not supported"}}))?;
                    }
                }
                Some("session/update") if params["sessionId"] == self.session => {
                    let update = &params["update"];
                    if prompt
                        && update["sessionUpdate"] == "agent_message_chunk"
                        && update["content"]["type"] == "text"
                    {
                        let chunk = update["content"]["text"].as_str().ok_or("protocol")?;
                        reply.append(chunk)?;
                    }
                    if prompt
                        && matches!(
                            update["sessionUpdate"].as_str(),
                            Some("tool_call" | "tool_call_update")
                        )
                    {
                        self.record(update, reply);
                    }
                    if prompt && update["sessionUpdate"] == "usage_update" {
                        self.context =
                            crate::transport::ContextWindow::read(&update["used"], &update["size"]);
                    }
                    if prompt
                        && self.planning
                        && ((update["sessionUpdate"] == "current_mode_update"
                            && update["currentModeId"] != PLAN)
                            || (update["sessionUpdate"] == "config_option_update"
                                && !confirmed_mode(update, PLAN)))
                    {
                        return Err("policyMismatch");
                    }
                    if update["sessionUpdate"] == "available_commands_update" {
                        self.commands = crate::catalog::commands(&update["availableCommands"]);
                    }
                    if update["sessionUpdate"] == "config_option_update" {
                        self.models = Models::read(update);
                        self.plan_supported = offers_plan_mode(update);
                    }
                }
                Some(_) => {}
                None if packet["id"] == self.next => {
                    if cancelling.is_some() {
                        return Err("cancelled");
                    }
                    if let Some(result) = packet.get("result") {
                        return Ok(result.clone());
                    }
                    if method == "session/prompt"
                        && packet["error"]["data"]["code"] == "context_length_exceeded"
                    {
                        return Err("contextOverflow");
                    }
                    return Err(match packet["error"]["code"].as_i64() {
                        Some(-32000) => "authRequired",
                        Some(-32601) => "incompatible",
                        Some(-32602) if method == "session/set_config_option" => "modelUnavailable",
                        _ => "protocol",
                    });
                }
                None => return Err("protocol"),
            }
        }
    }

    fn record(&self, call: &Value, reply: &mut Reply) {
        let Some(id) = call["toolCallId"].as_str() else {
            return;
        };
        let (paths, detail) = details(call, &self.folder);
        let title = call["title"].as_str();
        let fallback = paths.first().map(|p| short(&self.folder, p));
        reply.begin(
            id,
            kind(call),
            title.or(fallback).unwrap_or("Tool"),
            &detail,
        );
        if call["sessionUpdate"] == "tool_call_update" {
            if let Some(title) = title {
                reply.rename(id, title);
            }
            if !detail.is_empty() {
                reply.output(id, &detail);
            }
        }
        match call["status"].as_str() {
            Some("completed") => reply.end(id, "done"),
            Some("failed") => reply.end(id, "failed"),
            _ => {}
        }
    }

    fn review(&self, id: &Value, params: &Value, prompt: bool, reply: &mut Reply) -> Result<()> {
        let call = &params["toolCall"];
        let allow = option(params, "allow_once");
        if prompt
            && !self.control.cancelled()
            && params["sessionId"] == self.session
            && call["kind"] == "read"
            && let Some(ref allow) = allow
            && let Some(path) = call["rawInput"]["path"].as_str()
            && crate::collection::readable(path)
            && call["rawInput"].as_object().is_some_and(|o| o.len() == 1)
            && call["locations"]
                .as_array()
                .is_none_or(|items| items.iter().all(|l| l["path"] == path))
        {
            return self.io.send(outcome(id, &json!(allow)));
        }
        if !prompt
            || self.access == Access::Read
            || self.control.cancelled()
            || params["sessionId"] != self.session
            || allow.is_none()
        {
            return self.io.send(outcome(id, &Value::Null));
        }
        self.record(call, reply);
        let (paths, mut detail) = details(call, &self.folder);
        let verdict = self.guard.as_ref().and_then(|guard| {
            let input = &call["rawInput"];
            let text = |keys: &[&str]| keys.iter().find_map(|key| input[key].as_str());
            if text(&["command", "CommandLine", "cmd"])
                .is_some_and(|command| guard.refuses(command, text(&["cwd", "Cwd", "workdir"])))
            {
                return Some(false);
            }
            if kind(call) == "edit" {
                return guard.edit(paths.iter().map(String::as_str));
            }
            None
        });
        if verdict == Some(false) {
            reply.end(call["toolCallId"].as_str().unwrap_or_default(), "blocked");
            return self
                .io
                .send(outcome(id, &json!(option(params, "reject_once"))));
        }
        if self.access == Access::Edit
            && call["kind"] == "edit"
            && if self.guard.is_some() {
                verdict == Some(true)
            } else {
                !paths.is_empty() && paths.iter().all(|path| inside(&self.folder, path))
            }
        {
            return self.io.send(outcome(id, &json!(allow)));
        }
        let input = &call["rawInput"];
        if let Some(command) = input["command"].as_str() {
            detail = format!("{command}\n{detail}");
            // Part of the text, so an answer for one folder never covers another.
            for key in ["cwd", "Cwd", "workdir"] {
                if let Some(folder) = input[key].as_str() {
                    detail = format!("{}\n{folder}", detail.trim_end());
                }
            }
        } else if detail.is_empty() && input.is_object() {
            detail = serde_json::to_string_pretty(input).unwrap_or_default();
        }
        let shown = self.control.ask(Approval {
            id: 0,
            kind: kind(call),
            title: call["title"].as_str().unwrap_or_default().into(),
            detail,
            reason: (!paths.is_empty()).then(|| paths.join("\n")),
            repeats: kind(call) == "command" && input["command"].is_string() && paths.is_empty(),
            token: json!({"id":id,"allow":allow,"reject":option(params, "reject_once"),
                "step":call["toolCallId"]}),
        });
        if shown {
            Ok(())
        } else {
            self.io.send(outcome(id, &Value::Null))
        }
    }

    pub fn prompt(
        &mut self,
        turn: &Turn,
        reply: &mut Reply,
        mut progress: impl FnMut(&Reply) -> bool,
    ) -> Result<()> {
        self.context = None;
        self.access = turn.access;
        self.guard = turn.guard.cloned();
        if let Some(model) = turn.model
            && self.models.current.as_deref() != Some(model)
        {
            let key = self.models.key.as_ref().ok_or("modelUnavailable")?;
            let result = self.call(
                "session/set_config_option",
                json!({"sessionId":self.session,"configId":key,"value":model}),
                reply,
                &mut progress,
            )?;
            self.models = Models::read(&result);
            if self.models.current.as_deref() != Some(model) {
                return Err("modelUnavailable");
            }
        }
        if let Some(effort) = turn.effort
            && let Some(key) = self.models.effort_key.clone()
            && !self.models.effort_is(effort)
        {
            let result = self.call(
                "session/set_config_option",
                json!({"sessionId":self.session,"configId":key,"value":effort}),
                reply,
                &mut progress,
            )?;
            self.models = Models::read(&result);
            if !self.models.effort_is(effort) {
                return Err("protocol");
            }
        }
        if self.control.cancelled() {
            return Err("cancelled");
        }
        // Only the restricted Copilot launcher can receive a planning turn here.
        if turn.planning || self.planning {
            if turn.access != Access::Read {
                return Err("policyMismatch");
            }
            let mode = if turn.planning { PLAN } else { AGENT };
            let result = self.call(
                "session/set_config_option",
                json!({"sessionId":self.session,"configId":"mode","value":mode}),
                reply,
                &mut progress,
            )?;
            if !confirmed_mode(&result, mode) {
                return Err("policyMismatch");
            }
            self.planning = turn.planning;
        }
        let mut content = vec![json!({"type":"text","text":turn.body})];
        content.extend(
            turn.files
                .iter()
                .map(|f| json!({"type":"image","mimeType":f.mime,"data":f.data})),
        );
        let result = self.call(
            "session/prompt",
            json!({"sessionId":self.session,
            "prompt":content}),
            reply,
            &mut progress,
        )?;
        match result["stopReason"].as_str() {
            Some("end_turn") => Ok(()),
            Some("cancelled") => Err("cancelled"),
            Some("max_tokens" | "max_turn_requests") => Err("limit"),
            _ => Err("interrupted"),
        }
    }
}
