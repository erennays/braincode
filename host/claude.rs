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
    transport::provider_command(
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
            "--no-session-persistence",
            "--safe-mode",
            "--restricted",
            "--strict-mcp-config",
            "--tools",
            "Read,Glob,Grep",
            "--permission-mode",
            "dontAsk",
        ],
    )
}

pub struct Client {
    pub io: Transport,
    pub models: Models,
    cancel: Arc<AtomicBool>,
    next: u64,
}

impl Client {
    pub fn connect(folder: &str, cancel: Arc<AtomicBool>) -> Result<Self> {
        let mut client = Self {
            io: Transport::launch(folder, &command()?)?,
            models: Models::default(),
            cancel,
            next: 0,
        };
        let info = client.control(json!({"subtype":"initialize"}))?;
        if info["current_permission_mode"] != "dontAsk" {
            return Err("policyMismatch");
        }
        let account = &info["account"];
        if account["apiProvider"] != "firstParty"
            || account["subscriptionType"]
                .as_str()
                .is_none_or(str::is_empty)
            || account["apiKeySource"]
                .as_str()
                .is_some_and(|source| !source.is_empty() && source != "none")
        {
            return Err("subscriptionRequired");
        }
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
            });
            if id == "default" {
                client.models.current = Some(id.into())
            }
        }
        if client.models.current.is_none() {
            return Err("modelUnavailable");
        }
        Ok(client)
    }

    fn receive(&self) -> Result<Option<Value>> {
        match self.io.output.recv_timeout(Duration::from_millis(100)) {
            Ok(packet) if packet["type"] == "control_request" => {
                self.io.send(
                    json!({"type":"control_response","response":{"request_id":packet["request_id"],
                    "subtype":"error","error":"Request denied"}}),
                )?;
                Ok(None)
            }
            Ok(packet) => Ok(Some(packet)),
            Err(RecvTimeoutError::Timeout) => Ok(None),
            Err(_) => Err("disconnected"),
        }
    }

    fn send(&mut self, request: Value) -> Result<()> {
        self.next += 1;
        self.io.send(
            json!({"type":"control_request","request_id":self.next.to_string(),"request":request}),
        )
    }

    fn control(&mut self, request: Value) -> Result<Value> {
        if self.cancel.load(Ordering::Relaxed) {
            return Err("cancelled");
        }
        self.send(request)?;
        let id = self.next.to_string();
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(20) {
            if self.cancel.load(Ordering::Relaxed) {
                return Err("cancelled");
            }
            let Some(packet) = self.receive()? else {
                continue;
            };
            if packet["type"] == "control_response" && packet["response"]["request_id"] == id {
                return if packet["response"]["subtype"] == "success" {
                    Ok(packet["response"]["response"].clone())
                } else {
                    Err("protocol")
                };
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
        if model != self.models.current.as_deref() {
            self.control(json!({"subtype":"set_model","model":model}))?;
            self.models.current = model.map(str::to_owned);
        }
        // Flag settings belong to this CLI process, not the user's saved preferences.
        self.control(json!({"subtype":"apply_flag_settings","settings":{"effortLevel":effort}}))?;
        if self.cancel.load(Ordering::Relaxed) {
            return Err("cancelled");
        }
        self.io.send(
            json!({"type":"user","session_id":"","parent_tool_use_id":null,
          "message":{"role":"user","content":[{"type":"text","text":body}]}}),
        )?;
        let mut text = String::new();
        let start = Instant::now();
        let mut last = start;
        let mut cancelling = None;
        loop {
            if start.elapsed() > Duration::from_secs(1800) {
                return Err("timeout");
            }
            if self.cancel.load(Ordering::Relaxed) {
                if cancelling.is_none() {
                    self.send(json!({"subtype":"interrupt"}))?;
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
            if !packet["parent_tool_use_id"].is_null() {
                continue;
            }
            match packet["type"].as_str() {
                Some("stream_event")
                    if packet["event"]["type"] == "content_block_start"
                        && packet["event"]["content_block"]["type"] == "text"
                        && !text.is_empty() =>
                {
                    text.push_str("\n\n");
                }
                Some("stream_event")
                    if packet["event"]["type"] == "content_block_delta"
                        && packet["event"]["delta"]["type"] == "text_delta" =>
                {
                    let chunk = packet["event"]["delta"]["text"]
                        .as_str()
                        .ok_or("protocol")?;
                    if text.len() + chunk.len() > MAX_REPLY {
                        return Err("tooLarge");
                    }
                    text.push_str(chunk);
                }
                Some("result") => {
                    let success = packet["subtype"] == "success" && packet["is_error"] != true;
                    // The result repeats only the last text block, so streamed text wins.
                    if success
                        && text.is_empty()
                        && let Some(answer) = packet["result"].as_str().filter(|s| !s.is_empty())
                    {
                        if answer.len() > MAX_REPLY {
                            return Err("tooLarge");
                        }
                        text = answer.to_owned();
                    }
                    if !progress(&text) {
                        return Err("interrupted");
                    }
                    if cancelling.is_some() {
                        return Err("cancelled");
                    }
                    return if success { Ok(()) } else { Err("interrupted") };
                }
                _ => {}
            }
        }
    }
}
