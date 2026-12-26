use crate::transport::{MAX_REPLY, Model, Models, Result, Transport};
use serde_json::{Value, json};
use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc::RecvTimeoutError,
    },
    time::{Duration, Instant},
};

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
        if let Some(config) = result["configOptions"].as_array().and_then(|a| {
            a.iter()
                .find(|o| o["category"] == "model" && o["type"] == "select")
        }) {
            models.key = config["id"].as_str().map(str::to_owned);
            models.current = config["currentValue"].as_str().map(str::to_owned);
            if let Some(values) = config["options"].as_array() {
                options(values, &mut models.choices);
            }
        }
        models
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
    pub fn connect(folder: &str, cancel: Arc<AtomicBool>) -> Result<Self> {
        let io = Transport::launch(folder, &crate::transport::command("BRAINCODE_ACP")?)?;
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
