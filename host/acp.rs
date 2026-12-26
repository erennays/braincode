use crate::transport::{self, MAX_REPLY, Model, Models, Result, Transport};
use serde_json::{Value, json};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::RecvTimeoutError,
    },
    time::{Duration, Instant},
};

pub fn command() -> Result<Vec<String>> {
    transport::command("BRAINCODE_ACP")
}

pub fn antigravity() -> Result<Vec<String>> {
    transport::provider_command("agy", "BRAINCODE_ANTIGRAVITY", &["acp", "--sandbox"])
}

pub fn copilot() -> Result<Vec<String>> {
    transport::provider_command(
        "copilot",
        "BRAINCODE_COPILOT",
        &["--acp", "--available-tools", "view", "grep", "glob"],
    )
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
            name: name.chars().take(100).collect(),
        });
    }
}

impl Models {
    fn read(result: &Value) -> Self {
        let mut models = Self::default();
        if let Some(config) = select(result, "category", "model") {
            models.key = config["id"].as_str().map(str::to_owned);
            models.current = config["currentValue"].as_str().map(str::to_owned);
            if let Some(values) = config["options"].as_array() {
                options(values, &mut models.choices);
            }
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

pub struct Client {
    pub io: Transport,
    next: u64,
    session: String,
    pub models: Models,
    pub cancel: Arc<AtomicBool>,
}

impl Client {
    /// `required` names an option and the value that keeps the agent asking before it acts.
    pub fn connect(
        folder: &str,
        cancel: Arc<AtomicBool>,
        argv: &[String],
        required: Option<(&str, &str)>,
    ) -> Result<Self> {
        let io = Transport::launch(folder, argv)?;
        let mut client = Self {
            io,
            next: 0,
            session: String::new(),
            models: Models::default(),
            cancel,
        };
        let hello = client.call(
            "initialize",
            json!({
                "protocolVersion": 1, "clientCapabilities": {},
                "clientInfo": { "name":"braincode", "version":env!("CARGO_PKG_VERSION") }
            }),
            |_| true,
        )?;
        if hello["protocolVersion"] != 1 {
            return Err("incompatible");
        }
        let session = client.call("session/new", json!({"cwd":folder,"mcpServers":[]}), |_| {
            true
        })?;
        if let Some((id, value)) = required
            && select(&session, "id", id).is_none_or(|o| o["currentValue"] != value)
        {
            return Err("policyMismatch");
        }
        client.session = session["sessionId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("protocol")?
            .into();
        client.models = Models::read(&session);
        Ok(client)
    }

    fn call(
        &mut self,
        method: &str,
        params: Value,
        mut progress: impl FnMut(&str) -> bool,
    ) -> Result<Value> {
        self.next += 1;
        self.io
            .send(json!({"jsonrpc":"2.0","id":self.next,"method":method,"params":params}))?;
        let prompt = method == "session/prompt";
        let timeout = Duration::from_secs(if prompt { 1800 } else { 30 });
        let started = Instant::now();
        let mut last = Instant::now();
        let mut text = String::new();
        let mut cancelling = None;
        loop {
            if started.elapsed() > timeout {
                return Err("timeout");
            }
            if self.cancel.load(Ordering::Relaxed) {
                if !prompt
                    || cancelling.is_some_and(|t: Instant| t.elapsed() > Duration::from_secs(2))
                {
                    return Err("cancelled");
                }
                if cancelling.is_none() {
                    self.io.send(json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":self.session}}))?;
                    cancelling = Some(Instant::now());
                }
            }
            if last.elapsed() >= Duration::from_millis(250) {
                if !progress(&text) {
                    return Err("interrupted");
                }
                last = Instant::now();
            }
            let packet = match self.io.output.recv_timeout(Duration::from_millis(100)) {
                Ok(packet) => packet,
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
                    let reply = if name == "session/request_permission" {
                        json!({"jsonrpc":"2.0","id":id,"result":{"outcome":{"outcome":"cancelled"}}})
                    } else {
                        json!({"jsonrpc":"2.0","id":id,"error":{"code":-32601,"message":"Method not supported"}})
                    };
                    self.io.send(reply)?;
                }
                Some("session/update") if params["sessionId"] == self.session => {
                    let update = &params["update"];
                    if prompt
                        && update["sessionUpdate"] == "agent_message_chunk"
                        && update["content"]["type"] == "text"
                    {
                        let chunk = update["content"]["text"].as_str().ok_or("protocol")?;
                        if text.len() + chunk.len() > MAX_REPLY {
                            return Err("tooLarge");
                        }
                        text.push_str(chunk);
                    }
                    if update["sessionUpdate"] == "config_option_update" {
                        self.models = Models::read(update);
                    }
                }
                Some(_) => {}
                None if packet["id"] == self.next => {
                    if !progress(&text) {
                        return Err("interrupted");
                    }
                    if cancelling.is_some() {
                        return Err("cancelled");
                    }
                    if packet["error"]["code"] == -32000 {
                        return Err("authRequired");
                    }
                    return packet.get("result").cloned().ok_or("protocol");
                }
                None => return Err("protocol"),
            }
        }
    }

    pub fn prompt(
        &mut self,
        body: &str,
        model: Option<&str>,
        effort: Option<&str>,
        mut progress: impl FnMut(&str) -> bool,
    ) -> Result<()> {
        if let Some(model) = model
            && self.models.current.as_deref() != Some(model)
        {
            let key = self.models.key.as_ref().ok_or("modelUnavailable")?;
            let result = self.call(
                "session/set_config_option",
                json!({"sessionId":self.session,"configId":key,"value":model}),
                &mut progress,
            )?;
            self.models = Models::read(&result);
            if self.models.current.as_deref() != Some(model) {
                return Err("modelUnavailable");
            }
        }
        if let Some(effort) = effort
            && let Some(key) = self.models.effort_key.clone()
            && !self.models.effort_is(effort)
        {
            let result = self.call(
                "session/set_config_option",
                json!({"sessionId":self.session,"configId":key,"value":effort}),
                &mut progress,
            )?;
            self.models = Models::read(&result);
            if !self.models.effort_is(effort) {
                return Err("protocol");
            }
        }
        if self.cancel.load(Ordering::Relaxed) {
            return Err("cancelled");
        }
        let result = self.call(
            "session/prompt",
            json!({"sessionId":self.session,
            "prompt":[{"type":"text","text":body}]}),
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
