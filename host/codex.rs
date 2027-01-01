use crate::{
    activity::{Access, Approval, Control, Reply, diff, short},
    guard::Guard,
    transport::{self, Model, Models, Result, Transport, Turn},
    usage::{Report, Tokens},
};
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    path::Path,
    sync::mpsc::RecvTimeoutError,
    time::{Duration, Instant},
};

fn codex_error(info: &Value, fallback: &'static str) -> &'static str {
    match info.as_str() {
        Some("contextWindowExceeded") => "contextOverflow",
        Some("usageLimitExceeded") => "quota",
        Some("unauthorized") => "codexLogin",
        Some("httpConnectionFailed" | "connectionFailed" | "networkError") => "networkError",
        Some("modelNotFound" | "modelUnavailable") => "modelUnavailable",
        _ => fallback,
    }
}

pub fn command(path: Option<&str>) -> Result<Vec<String>> {
    transport::launcher(path, "codex", "BRAINCODE_CODEX", &["app-server"])
}

/// Smaller models otherwise give up without reading files or asking to leave the sandbox.
const ASKING: &str = "You can run commands that read files in the current folder. \
    Look there before saying a file is missing or unreadable. \
    Permission rules can change between messages. \
    When the current rules let you request approval and a task needs to write files or leave the sandbox, \
    request approval for that action instead of reporting that the folder is read-only. \
    If the user declines, stop and say so.";

/// Read-only sessions cannot ask. The others ask before leaving their sandbox.
fn policy(access: Access, folder: &str) -> (&'static str, &'static str, Value) {
    match access {
        Access::Read => (
            "read-only",
            "never",
            json!({"type":"readOnly","networkAccess":false}),
        ),
        Access::Ask => (
            "read-only",
            "on-request",
            json!({"type":"readOnly","networkAccess":false}),
        ),
        Access::Edit => (
            "workspace-write",
            "on-request",
            json!({"type":"workspaceWrite","writableRoots":[folder],"networkAccess":false,
                "excludeTmpdirEnvVar":false,"excludeSlashTmp":false}),
        ),
    }
}

/// What a file change shows in review, and every path it writes.
#[derive(Default)]
struct Change {
    title: String,
    detail: String,
    paths: Vec<String>,
    /// Deletes or moves a file, which always needs an answer in the notes folder.
    removes: bool,
}

fn change(item: &Value, folder: &str) -> Change {
    let (title, detail) = changes(item, folder);
    let mut change = Change {
        title,
        detail,
        ..Change::default()
    };
    for row in item["changes"].as_array().into_iter().flatten() {
        let moved = row["kind"]["move_path"]
            .as_str()
            .or_else(|| row["kind"]["movePath"].as_str());
        change.removes |= moved.is_some() || row["kind"]["type"] == "delete";
        change.paths.extend(
            row["path"]
                .as_str()
                .into_iter()
                .chain(moved)
                .map(str::to_owned),
        );
    }
    change
}

/// Added and deleted files arrive as plain content, updates as a unified diff.
fn changes(item: &Value, folder: &str) -> (String, String) {
    let mut names = Vec::new();
    let mut detail = String::new();
    for change in item["changes"].as_array().into_iter().flatten() {
        let name = short(folder, change["path"].as_str().unwrap_or("?"));
        let text = change["diff"].as_str().unwrap_or_default();
        names.push(name);
        detail += name;
        if let Some(target) = change["kind"]["move_path"]
            .as_str()
            .or_else(|| change["kind"]["movePath"].as_str())
        {
            detail += " → ";
            detail += short(folder, target);
        }
        detail.push('\n');
        detail += &match change["kind"]["type"].as_str() {
            Some("add") => diff("", text),
            Some("delete") => diff(text, ""),
            _ => text.to_owned() + "\n",
        };
    }
    (names.join(", "), detail)
}

fn record(reply: &mut Reply, item: &Value, folder: &str) {
    let Some(id) = item["id"].as_str() else {
        return;
    };
    match item["type"].as_str() {
        Some("commandExecution") => {
            let actions = item["commandActions"].as_array();
            let every = |kinds: &[&str]| {
                actions.is_some_and(|a| {
                    !a.is_empty() && a.iter().all(|x| kinds.iter().any(|k| x["type"] == *k))
                })
            };
            let kind = if every(&["read"]) {
                "read"
            } else if every(&["read", "search", "listFiles"]) {
                "search"
            } else {
                "command"
            };
            reply.begin(id, kind, item["command"].as_str().unwrap_or_default(), "");
            if let Some(output) = item["aggregatedOutput"].as_str() {
                reply.output(id, output);
            }
        }
        Some("fileChange") => {
            let (title, detail) = changes(item, folder);
            reply.begin(id, "edit", &title, &detail);
        }
        Some("webSearch") => {
            reply.begin(id, "search", item["query"].as_str().unwrap_or_default(), "")
        }
        Some("mcpToolCall") => {
            reply.begin(id, "other", item["tool"].as_str().unwrap_or_default(), "")
        }
        _ => {}
    }
}

pub struct Client {
    pub version: Option<String>,
    pub io: Transport,
    pub models: Models,
    pub report: Report,
    pub context: Option<crate::transport::ContextWindow>,
    /// Codex reports running totals for the thread.
    total: Tokens,
    control: Control,
    folder: String,
    next: u64,
    thread: String,
}

impl Client {
    pub fn limits(folder: &str) -> Result<Report> {
        let mut client = Self::initialize(None, folder, Control::default(), &Default::default())?;
        client.read_limits();
        Ok(client.report)
    }
    fn initialize(
        path: Option<&str>,
        folder: &str,
        control: Control,
        servers: &crate::mcp::Servers,
    ) -> Result<Self> {
        let mut client = Self {
            version: None,
            io: Transport::launch(folder, &command(path)?, servers)?.track(&control),
            models: Models::default(),
            report: Report::default(),
            context: None,
            total: Tokens::default(),
            control,
            folder: folder.into(),
            next: 0,
            thread: String::new(),
        };
        let hello=client.call("initialize",json!({
            "clientInfo":{"name":"braincode","title":"BrainCode","version":env!("CARGO_PKG_VERSION")},
            "capabilities":{"experimentalApi":false}
        }))?;
        client.version = transport::version(&hello["serverInfo"]["version"]);
        client.io.send(json!({"method":"initialized"}))?;
        client.check_account()?;
        Ok(client)
    }
    pub fn connect(
        path: Option<&str>,
        folder: &str,
        control: Control,
        access: Access,
        disabled: &HashSet<String>,
        servers: &crate::mcp::Servers,
    ) -> Result<Self> {
        let mut client = Self::initialize(path, folder, control, servers)?;
        client.list_models()?;
        let (sandbox, approval, expected) = policy(access, folder);
        let mut params = json!({
            "cwd":folder,"approvalPolicy":approval,"sandbox":sandbox,"ephemeral":true,
            "modelProvider":"openai","developerInstructions":ASKING
        });
        if !disabled.is_empty() {
            let list = client
                .call("skills/list", json!({"cwds":[folder]}))
                .map_err(|e| {
                    if e == "cancelled" {
                        e
                    } else {
                        "skillListFailed"
                    }
                })?;
            let data = list["data"]
                .as_array()
                .filter(|rows| !rows.is_empty())
                .ok_or("skillListFailed")?;
            let mut config = Vec::new();
            for row in data {
                for skill in row["skills"].as_array().ok_or("skillListFailed")? {
                    if skill["scope"].as_str().ok_or("skillListFailed")? == "system" {
                        continue;
                    }
                    let path = Path::new(skill["path"].as_str().ok_or("skillListFailed")?);
                    if !path.is_absolute() {
                        return Err("skillListFailed");
                    }
                    let name = path
                        .parent()
                        .and_then(Path::file_name)
                        .and_then(|n| n.to_str())
                        .ok_or("skillListFailed")?;
                    if disabled.contains(name) {
                        config.push(json!({"path":path,"enabled":false}));
                    }
                }
            }
            if !config.is_empty() {
                params["config"] = json!({"skills":{"config":config}});
            }
        }
        // Codex would also start the servers in its own settings, in every access mode.
        let own = client
            .call("config/read", json!({"cwd":folder,"includeLayers":false}))
            .map_err(|e| if e == "cancelled" { e } else { "mcpIsolation" })?;
        let mut list = servers.codex();
        for name in own["config"]["mcp_servers"]
            .as_object()
            .into_iter()
            .flat_map(|own| own.keys())
        {
            list[name] = json!({"enabled":false});
        }
        if list.as_object().is_some_and(|list| !list.is_empty()) {
            params["config"]["mcp_servers"] = list;
        }
        let result = client.call("thread/start", params)?;
        if result["sandbox"]["type"] != expected["type"]
            || result["sandbox"]
                .get("networkAccess")
                .is_some_and(|v| v != false)
            || result["approvalPolicy"] != approval
            || result["modelProvider"] != "openai"
        {
            return Err("policyMismatch");
        }
        client.thread = result["thread"]["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("protocol")?
            .into();
        client.report.session = Some(crate::history::session("codex", &client.thread));
        if let Some(model) = result["model"].as_str()
            && client.models.choices.iter().any(|m| m.id == model)
        {
            client.models.current = Some(model.to_owned());
        }
        client.read_limits();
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

    /// Limits are extra information, so a failure does not end the session.
    fn read_limits(&mut self) {
        let wait = Duration::from_secs(5);
        let Ok(result) = self.call_within("account/rateLimits/read", Value::Null, wait) else {
            return;
        };
        match result["rateLimitsByLimitId"].as_object() {
            Some(all) if !all.is_empty() => {
                all.values().for_each(|limit| self.report.codex(limit));
            }
            _ => self.report.codex(&result["rateLimits"]),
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
                let images = item["inputModalities"]
                    .as_array()
                    .map(|list| list.iter().any(|v| v == "image"));
                if item["isDefault"] == true {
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
                    images,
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
        if self.models.choices.is_empty() {
            Err("modelUnavailable")
        } else {
            Ok(())
        }
    }

    fn send(&mut self, method: &str, params: Value) -> Result<()> {
        self.next += 1;
        self.io
            .send(json!({"method":method,"params":params,"id":self.next}))
    }

    fn receive(&self) -> Result<Option<Value>> {
        match self.io.output.recv_timeout(Duration::from_millis(100)) {
            Ok(Ok(packet)) => Ok(Some(packet)),
            Ok(Err(error)) => Err(error),
            Err(RecvTimeoutError::Timeout) => Ok(None),
            Err(_) => Err("disconnected"),
        }
    }

    fn decline(&self, packet: &Value) -> Result<()> {
        let id = &packet["id"];
        self.io.send(match packet["method"].as_str() {
            Some("item/commandExecution/requestApproval" | "item/fileChange/requestApproval") => {
                json!({"id":id,"result":{"decision":"decline"}})
            }
            _ => json!({"id":id,"error":{"code":-32601,"message":"Method not supported"}}),
        })
    }

    /// Shows a request to the user, or declines what this session cannot allow.
    fn review(
        &self,
        packet: &Value,
        turn: &str,
        access: Access,
        edits: &HashMap<String, Change>,
        guard: Option<&Guard>,
        reply: &mut Reply,
    ) -> Result<()> {
        let p = &packet["params"];
        let item = p["itemId"].as_str().unwrap_or_default();
        if packet["method"] == "item/tool/requestUserInput"
            && p["threadId"] == self.thread
            && p["turnId"] == turn
            && self
                .control
                .question(json!({"id":packet["id"]}), &p["questions"])
        {
            return Ok(());
        }
        let edit = edits.get(item);
        let verdict = guard.and_then(|guard| match packet["method"].as_str() {
            Some("item/commandExecution/requestApproval") => guard
                .refuses(p["command"].as_str().unwrap_or_default(), p["cwd"].as_str())
                .then_some(false),
            Some("item/fileChange/requestApproval") => {
                guard.edit(edit?.paths.iter().map(String::as_str))
            }
            _ => None,
        });
        if verdict == Some(false) {
            reply.end(item, "blocked");
            return self.decline(packet);
        }
        if verdict == Some(true)
            && access == Access::Edit
            && !self.control.cancelled()
            && p["threadId"] == self.thread
            && p["turnId"] == turn
            && p["grantRoot"].is_null()
            && edit.is_some_and(|edit| !edit.removes)
        {
            return self
                .io
                .send(json!({"id":packet["id"],"result":{"decision":"accept"}}));
        }
        let shown = access != Access::Read
            && !self.control.cancelled()
            && p["threadId"] == self.thread
            && p["turnId"] == turn
            && match packet["method"].as_str() {
                Some("item/commandExecution/requestApproval") => {
                    let host = p["networkApprovalContext"]["host"].as_str();
                    let command = p["command"].as_str().or(host).unwrap_or_default();
                    let reason = [host.filter(|h| *h != command), p["reason"].as_str()];
                    let reason: Vec<_> = reason.into_iter().flatten().collect();
                    !command.trim().is_empty()
                        && self.control.ask(Approval {
                            id: 0,
                            kind: "command",
                            title: p["cwd"].as_str().unwrap_or(&self.folder).into(),
                            detail: command.into(),
                            reason: (!reason.is_empty()).then(|| reason.join("\n")),
                            // Network access is asked separately and stays a one-time answer.
                            repeats: host.is_none(),
                            token: json!({"id":packet["id"],"step":item}),
                        })
                }
                Some("item/fileChange/requestApproval") => {
                    edit.is_some_and(|Change { title, detail, .. }| {
                        self.control.ask(Approval {
                            id: 0,
                            kind: "edit",
                            title: p["grantRoot"].as_str().unwrap_or(title).into(),
                            detail: detail.clone(),
                            reason: p["reason"].as_str().map(str::to_owned),
                            repeats: false,
                            token: json!({"id":packet["id"],"step":item}),
                        })
                    })
                }
                _ => false,
            };
        if shown { Ok(()) } else { self.decline(packet) }
    }

    fn call(&mut self, method: &str, params: Value) -> Result<Value> {
        self.call_within(method, params, Duration::from_secs(20))
    }

    fn call_within(&mut self, method: &str, params: Value, limit: Duration) -> Result<Value> {
        if self.control.cancelled() {
            return Err("cancelled");
        }
        self.send(method, params)?;
        let start = Instant::now();
        while start.elapsed() < limit {
            if self.control.cancelled() {
                return Err("cancelled");
            }
            let Some(packet) = self.receive()? else {
                continue;
            };
            if packet["method"] == "account/rateLimits/updated" {
                self.report.codex(&packet["params"]["rateLimits"]);
            } else if packet.get("method").is_some() {
                if packet.get("id").is_some() {
                    self.decline(&packet)?;
                }
            } else if packet["id"] == self.next {
                if let Some(result) = packet.get("result") {
                    return Ok(result.clone());
                }
                return Err(codex_error(
                    &packet["error"]["data"]["codexErrorInfo"],
                    "protocol",
                ));
            }
        }
        Err("timeout")
    }

    pub fn prompt(
        &mut self,
        options: &Turn,
        reply: &mut Reply,
        mut progress: impl FnMut(&Reply) -> bool,
    ) -> Result<()> {
        self.check_account()?;
        self.context = None;
        let model = options.model.ok_or("modelRequired")?;
        // Among notes the sandbox stays read-only, so each edit is checked before it happens.
        let access = match options.access {
            Access::Edit if options.guard.is_some() => Access::Ask,
            access => access,
        };
        let (_, approval, sandbox) = policy(access, &self.folder);
        let mut input = vec![json!({"type":"text","text":options.body})];
        input.extend(
            options.files.iter().map(
                |f| json!({"type":"image","url":format!("data:{};base64,{}", f.mime, f.data)}),
            ),
        );
        let mut params = json!({"threadId":self.thread,"input":input,
            "model":model,"approvalPolicy":approval,"approvalsReviewer":"user","sandboxPolicy":sandbox});
        if let Some(effort) = options.effort {
            params["effort"] = json!(effort);
        }
        let result = self.call("turn/start", params)?;
        let turn = result["turn"]["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("protocol")?;
        self.models.current = Some(model.into());
        let before = self.total;
        let mut edits = HashMap::new();
        let mut item = String::new();
        let mut offset = 0;
        let mut start = Instant::now();
        let mut last = start;
        let mut cancelling = None;
        let mut steers = Vec::new();
        let mut done: Option<(Instant, Result<()>)> = None;
        loop {
            if start.elapsed() > Duration::from_secs(1800) {
                return Err("timeout");
            }
            if self.control.cancelled() {
                if cancelling.is_none() {
                    self.control.refuse_all();
                    self.send(
                        "turn/interrupt",
                        json!({"threadId":self.thread,"turnId":turn}),
                    )?;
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
                self.io
                    .send(json!({"id":answer.token["id"],"result":{"answers":answer.answers}}))?;
                answer.record(reply);
                if !progress(reply) {
                    return Err("interrupted");
                }
            }
            for (token, allow) in self.control.answers() {
                let decision = if allow { "accept" } else { "decline" };
                if !allow {
                    reply.end(token["step"].as_str().unwrap_or_default(), "declined");
                }
                self.io
                    .send(json!({"id":token["id"],"result":{"decision":decision}}))?;
            }
            // The turn can end before the agent answers a message that was sent to it.
            if let Some((at, result)) = &done
                && (steers.is_empty() || at.elapsed() > Duration::from_secs(2))
            {
                if !steers.is_empty() {
                    self.control.doubt();
                }
                return *result;
            }
            if done.is_none() && cancelling.is_none() {
                for steer in self.control.steers() {
                    self.send(
                        "turn/steer",
                        json!({"threadId":self.thread,"expectedTurnId":turn,
                            "input":[{"type":"text","text":steer.body}]}),
                    )?;
                    steers.push((self.next, steer));
                }
            }
            let Some(packet) = self.receive()? else {
                continue;
            };
            if packet.get("method").is_none()
                && let Some(index) = steers.iter().position(|(id, _)| packet["id"] == *id)
            {
                let (_, steer) = steers.remove(index);
                if packet.get("result").is_some() {
                    self.control.join(&steer, reply);
                } else {
                    self.control.unsteer(steer.row);
                }
                continue;
            }
            if packet.get("id").is_some() && packet.get("method").is_some() {
                self.review(&packet, turn, options.access, &edits, options.guard, reply)?;
                continue;
            }
            let p = &packet["params"];
            if packet["method"] == "account/rateLimits/updated" {
                self.report.codex(&p["rateLimits"]);
            }
            if p["threadId"] != self.thread {
                continue;
            }
            let (id, chunk, replace) = match packet["method"].as_str() {
                Some("turn/completed") if p["turn"]["id"] == turn => {
                    if cancelling.is_some() {
                        return Err("cancelled");
                    }
                    let result = match p["turn"]["status"].as_str() {
                        Some("completed") => Ok(()),
                        Some("interrupted") => Err("cancelled"),
                        _ => Err(codex_error(
                            &p["turn"]["error"]["codexErrorInfo"],
                            "interrupted",
                        )),
                    };
                    if result.is_err() || steers.is_empty() {
                        return result;
                    }
                    done = Some((Instant::now(), result));
                    continue;
                }
                Some("serverRequest/resolved") => {
                    self.control.withdraw(|token| token["id"] == p["requestId"]);
                    continue;
                }
                _ if p["turnId"] != turn => continue,
                Some("thread/tokenUsage/updated") => {
                    let usage = &p["tokenUsage"];
                    self.context = crate::transport::ContextWindow::read(
                        &usage["last"]["totalTokens"],
                        &usage["modelContextWindow"],
                    );
                    let total = &usage["total"];
                    if !total.is_object() {
                        continue;
                    }
                    let count = |key: &str| total[key].as_u64();
                    let input = count("inputTokens");
                    let output = count("outputTokens");
                    self.total = Tokens {
                        writes: count("cacheWriteInputTokens"),
                        // Codex does not say how long a write lives. Price it as the short one.
                        hour: Some(0),
                        input: input.unwrap_or(before.input),
                        cached: count("cachedInputTokens").unwrap_or(before.cached),
                        output: output.unwrap_or(before.output),
                        reasoning: count("reasoningOutputTokens"),
                        processed: count("totalTokens"),
                        partial: input.is_none() || output.is_none(),
                    };
                    self.report.tokens = Some(Tokens {
                        writes: self
                            .total
                            .writes
                            .map(|n| n.saturating_sub(before.writes.unwrap_or(0))),
                        hour: Some(0),
                        input: self.total.input.saturating_sub(before.input),
                        cached: self.total.cached.saturating_sub(before.cached),
                        output: self.total.output.saturating_sub(before.output),
                        reasoning: self
                            .total
                            .reasoning
                            .map(|n| n.saturating_sub(before.reasoning.unwrap_or(0))),
                        processed: self.total.processed.map(|n| {
                            n.saturating_sub(
                                before
                                    .processed
                                    .unwrap_or(before.input.saturating_add(before.output)),
                            )
                        }),
                        partial: self.total.partial,
                    });
                    continue;
                }
                Some("item/started") => {
                    if p["item"]["type"] == "fileChange"
                        && let Some(id) = p["item"]["id"].as_str()
                    {
                        edits.insert(id.to_owned(), change(&p["item"], &self.folder));
                    }
                    record(reply, &p["item"], &self.folder);
                    continue;
                }
                Some("item/commandExecution/outputDelta") => {
                    if let (Some(id), Some(delta)) = (p["itemId"].as_str(), p["delta"].as_str()) {
                        reply.extend(id, delta);
                    }
                    continue;
                }
                Some("item/agentMessage/delta") => (&p["itemId"], &p["delta"], false),
                Some("item/completed") if p["item"]["type"] == "agentMessage" => {
                    (&p["item"]["id"], &p["item"]["text"], true)
                }
                Some("item/completed") => {
                    let item = &p["item"];
                    record(reply, item, &self.folder);
                    if let Some(id) = item["id"].as_str() {
                        reply.end(
                            id,
                            match item["status"].as_str() {
                                Some("failed") => "failed",
                                Some("declined") => "declined",
                                _ => "done",
                            },
                        );
                    }
                    continue;
                }
                _ => continue,
            };
            let id = id.as_str().ok_or("protocol")?;
            let chunk = chunk.as_str().ok_or("protocol")?;
            if id != item {
                reply.section();
                offset = reply.text.len();
                item = id.to_owned();
            }
            if replace {
                reply.replace_from(offset, chunk)?;
            } else {
                reply.append(chunk)?;
            }
        }
    }
}
