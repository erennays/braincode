use crate::questions::{Answer, Form, Submission};
use crate::transport::{MAX_REPLY, Result};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs,
    path::{Component, Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};

const MAX_STEPS: usize = 200;
pub const MAX_DETAIL: usize = 8 * 1024;
const MAX_DETAILS: usize = 128 * 1024;
const MAX_REVIEW: usize = 128 * 1024;

#[derive(Default, Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Access {
    /// No edits and no commands.
    #[default]
    Read,
    /// Every edit and command needs an answer.
    Ask,
    /// Edits inside the project folder pass. Everything else needs an answer.
    Edit,
}

/// A request that pauses the agent until the user answers.
#[derive(Clone, Serialize)]
pub struct Approval {
    pub id: u64,
    pub kind: &'static str,
    pub title: String,
    pub detail: String,
    pub reason: Option<String>,
    /// The same request can be allowed for the rest of the session.
    pub repeats: bool,
    /// Private data the adapter needs for its reply.
    #[serde(skip)]
    pub token: Value,
}

/// A queued message that should join the running turn instead of waiting for the next one.
pub struct Steer {
    pub row: i64,
    pub body: String,
}

#[derive(Default)]
struct Desk {
    steers: Vec<Steer>,
    /// Queue rows that the agent has not answered yet, or that still have to leave the queue.
    steering: Vec<i64>,
    joined: Vec<i64>,
    /// The agent may have a message that it never confirmed, so nothing is sent on its own.
    unsure: bool,
    forms: Vec<Form>,
    submissions: Vec<Submission>,
    waiting: Vec<Approval>,
    mcp: std::collections::HashMap<u64, std::sync::mpsc::Sender<bool>>,
    in_turn: bool,
    /// Requests that the user allowed until the session ends. New turns keep them.
    allowed: Vec<(String, String)>,
    track_reviews: bool,
    reviews: Vec<Step>,
    answers: Vec<(Value, bool)>,
}

impl Desk {
    fn allows(&self, approval: &Approval) -> bool {
        self.allowed
            .iter()
            .any(|(title, detail)| *title == approval.title && *detail == approval.detail)
    }

    fn record(&mut self, approval: Approval, allow: bool) {
        if self.track_reviews {
            self.reviews.push(Step {
                id: String::new(),
                kind: approval.kind,
                title: clip(
                    if approval.kind == "command" {
                        &approval.detail
                    } else {
                        &approval.title
                    },
                    500,
                ),
                detail: String::new(),
                status: if allow { "allowed" } else { "declined" },
                at: 0,
            });
        }
        if let Some(sender) = self.mcp.remove(&approval.id) {
            let _ = sender.send(allow);
        } else {
            self.answers.push((approval.token, allow));
        }
    }
}

/// Shared by the request handlers and the thread that drives one agent process.
#[derive(Clone, Default)]
pub struct Control {
    pub process: Arc<std::sync::atomic::AtomicU32>,
    pub force: Arc<AtomicBool>,
    pub cancel: Arc<AtomicBool>,
    desk: Arc<Mutex<Desk>>,
}

impl Control {
    pub fn cancelled(&self) -> bool {
        self.cancel.load(Ordering::Relaxed)
    }

    fn desk(&self) -> std::sync::MutexGuard<'_, Desk> {
        self.desk.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Returns false when the request cannot be shown in full. The caller must decline it.
    pub fn ask(&self, approval: Approval) -> bool {
        self.enqueue(approval, None)
    }

    pub fn ask_mcp(&self, approval: Approval, stopped: &AtomicBool) -> bool {
        let (send, receive) = std::sync::mpsc::channel();
        if !self.enqueue(approval, Some(send)) {
            return false;
        }
        while !stopped.load(Ordering::Acquire) && !self.cancelled() {
            match receive.recv_timeout(std::time::Duration::from_millis(100)) {
                Ok(answer) => return answer,
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                Err(_) => (),
            }
        }
        false
    }

    fn enqueue(
        &self,
        mut approval: Approval,
        sender: Option<std::sync::mpsc::Sender<bool>>,
    ) -> bool {
        let mut desk = self.desk();
        if self.cancelled()
            || desk.waiting.len() >= 16
            || desk.reviews.len() + desk.waiting.len() >= MAX_STEPS
            || approval.title.len() + approval.detail.len() > MAX_REVIEW
            || approval.title.trim().is_empty() && approval.detail.trim().is_empty()
        {
            return false;
        }
        // A delayed answer from a previous session must never match a new request.
        let Ok(random) = getrandom::u64() else {
            return false;
        };
        approval.id = random & ((1 << 53) - 1);
        if desk.waiting.iter().any(|a| a.id == approval.id) {
            return false;
        }
        if let Some(sender) = sender {
            if !desk.in_turn {
                return false;
            }
            desk.mcp.insert(approval.id, sender);
        }
        if approval.repeats && desk.allows(&approval) {
            desk.record(approval, true);
        } else {
            desk.waiting.push(approval);
        }
        true
    }

    pub fn question(&self, token: Value, rows: &Value) -> bool {
        let Some(form) = Form::parse(token, rows) else {
            return false;
        };
        let mut desk = self.desk();
        if self.cancelled()
            || desk.forms.len() >= 8
            || desk.forms.iter().any(|f| f.token["id"] == form.token["id"])
        {
            return false;
        }
        desk.forms.push(form);
        true
    }
    pub fn form(&self) -> Option<Form> {
        self.desk().forms.first().cloned()
    }
    pub fn needs_input(&self) -> bool {
        !self.desk().forms.is_empty()
    }
    pub fn submit(&self, id: u64, answers: &[Answer]) -> crate::workspace::Result<()> {
        use crate::workspace::Error;
        let mut desk = self.desk();
        let form = desk
            .forms
            .first()
            .filter(|f| f.id == id && !self.cancelled())
            .ok_or(Error::Stale)?;
        let submission = form.submit(answers).ok_or(Error::Invalid)?;
        desk.forms.remove(0);
        desk.submissions.push(submission);
        Ok(())
    }
    pub fn submissions(&self) -> Vec<Submission> {
        std::mem::take(&mut self.desk().submissions)
    }

    /// The queue row stays until the agent takes the message, so a refusal or a crash loses nothing.
    pub fn steer(&self, row: i64, body: String) {
        let mut desk = self.desk();
        if !desk.steering.contains(&row) {
            desk.steering.push(row);
            desk.steers.push(Steer { row, body });
        }
    }
    pub fn steers(&self) -> Vec<Steer> {
        std::mem::take(&mut self.desk().steers)
    }
    pub fn steering(&self) -> Vec<i64> {
        self.desk().steering.clone()
    }
    pub fn unsteer(&self, row: i64) {
        self.desk().steering.retain(|id| *id != row);
    }
    pub fn join(&self, steer: &Steer, reply: &mut Reply) {
        reply.note(&steer.body);
        self.desk().joined.push(steer.row);
    }
    pub fn doubt(&self) {
        self.desk().unsure = true;
    }
    pub fn unsure(&self) -> bool {
        self.desk().unsure
    }
    pub fn joined(&self) -> Vec<i64> {
        self.desk().joined.clone()
    }
    pub fn settle(&self, row: i64) {
        self.desk().joined.retain(|id| *id != row);
        self.unsteer(row);
    }

    pub fn needs_approval(&self) -> bool {
        !self.desk().waiting.is_empty()
    }

    pub fn waiting(&self) -> Vec<Approval> {
        self.desk().waiting.clone()
    }

    pub fn decide(&self, id: u64, allow: bool, always: bool) -> bool {
        let mut desk = self.desk();
        let Some(index) = desk.waiting.iter().position(|a| a.id == id) else {
            return false;
        };
        if always && !(allow && desk.waiting[index].repeats) {
            return false;
        }
        let approval = desk.waiting.remove(index);
        if always {
            let request = (approval.title.clone(), approval.detail.clone());
            desk.allowed.push(request);
        }
        desk.record(approval, allow);
        true
    }

    pub fn answers(&self) -> Vec<(Value, bool)> {
        std::mem::take(&mut self.desk().answers)
    }

    /// Drops requests the agent no longer waits for.
    pub fn withdraw(&self, matches: impl Fn(&Value) -> bool) {
        let mut desk = self.desk();
        desk.forms.retain(|f| !matches(&f.token));
        desk.submissions.retain(|s| !matches(&s.token));
        desk.waiting.retain(|a| !matches(&a.token));
    }

    /// Turns every open request into a refusal.
    pub fn refuse_all(&self) {
        let mut desk = self.desk();
        desk.forms.clear();
        desk.submissions.clear();
        let waiting = std::mem::take(&mut desk.waiting);
        for approval in waiting {
            desk.record(approval, false);
        }
    }

    pub fn track_reviews(&self, child: bool) {
        let mut desk = self.desk();
        desk.track_reviews = child;
        desk.in_turn = true;
    }

    pub fn finish_reviews(&self, reply: &mut Reply) {
        let mut desk = self.desk();
        desk.waiting.clear();
        desk.mcp.clear();
        desk.in_turn = false;
        let at = reply.text.encode_utf16().count();
        for mut step in desk.reviews.drain(..) {
            step.at = at;
            reply.steps.push(step);
        }
    }

    pub fn clear(&self) {
        let mut desk = self.desk();
        desk.forms.clear();
        desk.submissions.clear();
        desk.waiting.clear();
        desk.mcp.clear();
        desk.in_turn = false;
        desk.answers.clear();
        desk.reviews.clear();
        desk.steers.clear();
        desk.steering.clear();
        desk.joined.clear();
        desk.unsure = false;
    }
}

#[derive(Clone, Serialize)]
pub struct Step {
    #[serde(skip)]
    id: String,
    kind: &'static str,
    title: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    detail: String,
    status: &'static str,
    /// Position in the reply text, in UTF-16 units.
    at: usize,
}

#[derive(Clone, Default)]
pub struct Reply {
    pub text: String,
    pub steps: Vec<Step>,
    pub answer_files: Vec<crate::attachments::Attachment>,
    pub version: u64,
    gap: bool,
    /// A user message at the end that waits for the agent to finish its paragraph.
    floating: Option<usize>,
}

pub fn clip(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_owned();
    }
    let end = (0..=max).rev().find(|i| text.is_char_boundary(*i)).unwrap();
    format!("{}\n…", &text[..end])
}

fn clip_start(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_owned();
    }
    let start = (text.len() - max..=text.len())
        .find(|i| text.is_char_boundary(*i))
        .unwrap();
    format!("…\n{}", &text[start..])
}

impl Reply {
    /// Starts a new paragraph unless the text is already at one.
    pub fn section(&mut self) {
        self.gap = false;
        self.floating = None;
        if !self.text.is_empty() && !self.text.ends_with("\n\n") {
            self.text.push_str("\n\n");
        }
    }

    pub fn append(&mut self, chunk: &str) -> Result<()> {
        if self.gap {
            self.section();
        }
        if self.text.len() + chunk.len() > MAX_REPLY {
            return Err("tooLarge");
        }
        self.text.push_str(chunk);
        if let Some(index) = self.floating {
            self.steps[index].at = self.text.encode_utf16().count();
        }
        self.version += 1;
        Ok(())
    }

    pub fn replace_from(&mut self, offset: usize, text: &str) -> Result<()> {
        self.text.truncate(offset);
        self.append(text)
    }

    fn budget(&self) -> usize {
        let used: usize = self
            .steps
            .iter()
            .filter(|s| s.kind != "message")
            .map(|s| s.detail.len())
            .sum();
        MAX_DETAIL.min(MAX_DETAILS.saturating_sub(used))
    }

    pub fn begin(&mut self, id: &str, kind: &'static str, title: &str, detail: &str) {
        if self.steps.iter().any(|s| s.id == id) || self.steps.len() >= MAX_STEPS {
            return;
        }
        let detail = clip(detail, self.budget());
        self.steps.push(Step {
            id: id.into(),
            kind,
            title: clip(title, 500),
            detail,
            status: "running",
            at: self.text.encode_utf16().count(),
        });
        self.gap = true;
        self.floating = None;
        self.version += 1;
    }

    /// Records a user message that joined the running turn.
    pub fn note(&mut self, body: &str) {
        self.steps.push(Step {
            id: String::new(),
            kind: "message",
            title: String::new(),
            detail: clip(body, MAX_DETAIL),
            status: "done",
            at: self.text.encode_utf16().count(),
        });
        self.floating = Some(self.steps.len() - 1);
        self.version += 1;
    }

    fn step(&mut self, id: &str) -> Option<&mut Step> {
        self.version += 1;
        self.steps.iter_mut().find(|s| s.id == id)
    }

    /// Replaces the detail. Long output keeps its end, where errors usually are.
    pub fn output(&mut self, id: &str, detail: &str) {
        let budget = self.budget();
        if let Some(step) = self.step(id)
            && !matches!(step.status, "declined" | "blocked")
        {
            step.detail = clip_start(detail, budget.max(step.detail.len()));
        }
    }

    pub fn extend(&mut self, id: &str, chunk: &str) {
        let budget = self.budget();
        if let Some(step) = self.step(id) {
            let limit = budget.max(step.detail.len());
            step.detail.push_str(chunk);
            step.detail = clip_start(step.detail.trim_start_matches("…\n"), limit);
        }
    }

    pub fn is(&self, id: &str, kind: &str) -> bool {
        self.steps.iter().any(|s| s.id == id && s.kind == kind)
    }

    pub fn rename(&mut self, id: &str, title: &str) {
        if let Some(step) = self.step(id) {
            step.title = clip(title, 500);
        }
    }

    /// A refusal stays visible even when the agent reports it as an error afterwards.
    pub fn end(&mut self, id: &str, status: &'static str) {
        if let Some(step) = self.step(id)
            && !matches!(step.status, "declined" | "blocked")
        {
            step.status = status;
        }
    }

    /// Records what the Brain guard took out of the notes folder after the run.
    pub fn moved(&mut self, rows: Vec<(String, Option<String>)>) {
        for (path, target) in rows.into_iter().take(50) {
            self.steps.push(Step {
                id: String::new(),
                kind: "other",
                title: clip(&path, 500),
                status: if target.is_some() { "moved" } else { "failed" },
                detail: target.unwrap_or_default(),
                at: self.text.encode_utf16().count(),
            });
            self.version += 1;
        }
    }

    pub fn stop(&mut self) {
        for step in &mut self.steps {
            if step.status == "running" {
                step.status = "stopped";
            }
        }
    }
}

/// Checks a write target after resolving links. Git metadata never counts as project content.
pub fn inside(folder: &str, path: &str) -> bool {
    let Ok(root) = fs::canonicalize(folder) else {
        return false;
    };
    let path = Path::new(path);
    if path.as_os_str().is_empty() || path.components().any(|c| c == Component::ParentDir) {
        return false;
    }
    let path = root.join(path);
    let mut existing: PathBuf = path.clone();
    let mut missing = Vec::new();
    while fs::symlink_metadata(&existing).is_err() {
        let Some(name) = existing.file_name().map(|n| n.to_owned()) else {
            return false;
        };
        missing.push(name);
        if !existing.pop() {
            return false;
        }
    }
    let Ok(mut target) = fs::canonicalize(&existing) else {
        return false;
    };
    target.extend(missing.iter().rev());
    target.strip_prefix(&root).is_ok_and(|rest| {
        rest.components().next().is_some()
            && !rest
                .components()
                .any(|c| c.as_os_str().eq_ignore_ascii_case(".git"))
    })
}

/// Shows a path relative to the project when possible.
pub fn short<'a>(folder: &str, path: &'a str) -> &'a str {
    path.strip_prefix(folder)
        .and_then(|rest| rest.strip_prefix(['/', '\\']))
        .filter(|rest| !rest.is_empty())
        .unwrap_or(path)
}

pub fn diff(old: &str, new: &str) -> String {
    let lines = |text: &str, sign: char| {
        text.lines()
            .map(|line| format!("{sign}{line}\n"))
            .collect::<String>()
    };
    lines(old, '-') + &lines(new, '+')
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn request(detail: &str) -> Approval {
        Approval {
            id: 0,
            kind: "command",
            title: "Run".into(),
            detail: detail.into(),
            reason: None,
            repeats: false,
            token: json!({"id": detail}),
        }
    }

    #[test]
    fn an_answer_reaches_only_its_request_and_works_once() {
        let control = Control::default();
        assert!(control.ask(request("a")) && control.ask(request("b")));
        let ids: Vec<_> = control.waiting().iter().map(|a| a.id).collect();
        assert!(control.decide(ids[1], true, false));
        assert!(!control.decide(ids[1], true, false));
        assert_eq!(control.answers(), vec![(json!({"id": "b"}), true)]);
        control.refuse_all();
        assert_eq!(control.answers(), vec![(json!({"id": "a"}), false)]);
        assert!(!control.ask(request(&"x".repeat(MAX_REVIEW))));
    }

    #[test]
    fn steps_keep_refusals_and_separate_later_text() {
        let mut reply = Reply::default();
        reply.append("Çok").unwrap();
        reply.begin("1", "command", "ls", "");
        reply.end("1", "declined");
        reply.end("1", "failed");
        reply.append("Done").unwrap();
        assert_eq!(reply.text, "Çok\n\nDone");
        assert_eq!((reply.steps[0].status, reply.steps[0].at), ("declined", 3));
        reply.begin("2", "command", "long", "");
        reply.extend("2", &"é".repeat(MAX_DETAIL));
        assert!(reply.steps[1].detail.len() <= MAX_DETAIL + 8);
    }

    #[test]
    fn a_joined_message_waits_for_the_end_of_the_paragraph() {
        let mut reply = Reply::default();
        reply.append("Half").unwrap();
        reply.note("Use tabs");
        reply.append(" done").unwrap();
        reply.section();
        reply.append("Next").unwrap();
        assert_eq!(reply.text, "Half done\n\nNext");
        assert_eq!((reply.steps[0].kind, reply.steps[0].at), ("message", 9));
        let control = Control::default();
        control.steer(4, "a".into());
        control.steer(4, "a".into());
        let [steer] = control.steers().try_into().ok().unwrap();
        control.join(&steer, &mut reply);
        assert_eq!((control.steering(), control.joined()), (vec![4], vec![4]));
        control.settle(4);
        assert!(control.steering().is_empty() && control.joined().is_empty());
    }

    #[test]
    fn automatic_edits_stay_inside_the_project() {
        let base = std::env::temp_dir().join(format!("braincode-inside-{}", std::process::id()));
        let root = base.join("project");
        fs::create_dir_all(root.join(".git")).unwrap();
        fs::create_dir_all(base.join("project-other")).unwrap();
        let folder = root.to_str().unwrap();
        assert!(inside(folder, "src/new.rs"));
        assert!(inside(folder, root.join("a.txt").to_str().unwrap()));
        for path in ["", "../a", "src/../../a", ".git/config", "."] {
            assert!(!inside(folder, path), "{path}");
        }
        let other = base.join("project-other/a");
        assert!(!inside(folder, other.to_str().unwrap()));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(base.join("project-other"), root.join("link")).unwrap();
            std::os::unix::fs::symlink(base.join("absent"), root.join("dangling")).unwrap();
            assert!(!inside(folder, "link/a"));
            assert!(!inside(folder, "dangling"));
        }
        fs::remove_dir_all(base).unwrap();
    }
}
