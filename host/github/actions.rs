use super::{Location, detail::oid, inbox, request};
use crate::{
    git,
    workspace::{Error, Result},
};
use axum::Json;
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::BTreeSet, num::NonZeroU32, sync::Mutex};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
enum Action {
    Comment,
    Review,
    Approve,
    Changes,
    Merge,
    Close,
    Reopen,
    Worktree,
    Checkout,
}

#[derive(Deserialize)]
pub struct Write {
    #[serde(flatten)]
    at: Location,
    number: NonZeroU32,
    issues: bool,
    id: String,
    confirmed: bool,
    again: Option<bool>,
    action: Action,
    head: Option<String>,
    method: Option<String>,
    body: String,
}

pub(super) fn methods(repo: &Value) -> Value {
    let allowed: Vec<_> = [
        ("merge", "mergeCommitAllowed"),
        ("rebase", "rebaseMergeAllowed"),
        ("squash", "squashMergeAllowed"),
    ]
    .into_iter()
    .filter(|(_, field)| repo[*field] == true)
    .map(|(name, _)| name)
    .collect();
    json!(allowed)
}

fn merge(input: &Write, head: &str) -> Result<Value> {
    let method = input
        .method
        .as_deref()
        .filter(|_| input.again == Some(true))
        .ok_or(Error::Invalid)?;
    let data = inbox::query(
        &input.at,
        "query($owner:String!, $name:String!, $number:Int!) {
        repository(owner:$owner,name:$name) {
            mergeCommitAllowed rebaseMergeAllowed squashMergeAllowed
            pullRequest(number:$number) { state isDraft headRefOid mergeStateStatus }
        }
    }",
        json!({"number":input.number}),
    )?;
    let repo = &data["repository"];
    let pull = &repo["pullRequest"];
    if pull["headRefOid"] != head {
        return Err(Error::ChangedBranch);
    }
    if pull["state"] != "OPEN"
        || pull["isDraft"] != false
        || !matches!(
            pull["mergeStateStatus"].as_str(),
            Some("CLEAN" | "HAS_HOOKS")
        )
        || !methods(repo)
            .as_array()
            .is_some_and(|m| m.iter().any(|v| v == method))
    {
        return Err(Error::Forbidden);
    }
    Ok(json!({"sha":head,"merge_method":method}))
}

fn write(input: Write) -> Result<Value> {
    use Action::*;
    let n = input.number.get();
    let body = &input.body;
    if !input.confirmed
        || input.id.len() != 36
        || body.chars().count() > 65536
        || (input.issues && !matches!(input.action, Comment | Close | Reopen))
        || (matches!(input.action, Comment | Review | Changes) && body.trim().is_empty())
        || (!matches!(input.action, Comment | Review | Approve | Changes) && !body.is_empty())
    {
        return Err(Error::Invalid);
    }
    let head = || {
        input
            .head
            .as_deref()
            .filter(|s| oid(s))
            .ok_or(Error::Invalid)
    };
    inbox::verify(&input.at)?;
    // A repeated confirmation must never launch another process, even if the first response was lost.
    static SENT: Mutex<BTreeSet<String>> = Mutex::new(BTreeSet::new());
    if !SENT
        .lock()
        .map_err(|_| Error::Storage)?
        .insert(input.id.clone())
    {
        return Ok(json!({"uncertain":true}));
    }
    let (verb, path, payload) = match input.action {
        Worktree | Checkout => {
            let root = git::repository(input.at.project, None, &input.at.folder)?;
            let folder = git::checkout_pull(&root, n, head()?, matches!(input.action, Worktree))?;
            return Ok(json!({"folder":folder}));
        }
        Comment => ("POST", format!("issues/{n}/comments"), json!({"body":body})),
        Review | Approve | Changes => {
            let event = match input.action {
                Approve => "APPROVE",
                Changes => "REQUEST_CHANGES",
                _ => "COMMENT",
            };
            (
                "POST",
                format!("pulls/{n}/reviews"),
                json!({"body":body,"event":event,"commit_id":head()?}),
            )
        }
        Close | Reopen => {
            let kind = if input.issues { "issues" } else { "pulls" };
            let state = if matches!(input.action, Close) {
                "closed"
            } else {
                "open"
            };
            ("PATCH", format!("{kind}/{n}"), json!({"state":state}))
        }
        Merge => ("PUT", format!("pulls/{n}/merge"), merge(&input, head()?)?),
    };
    let endpoint = format!("repos/{}/{path}", input.at.repo);
    let reply = match request(verb, &endpoint, payload) {
        Ok(reply) => reply,
        // GitHub answered, so nothing was written. Every other failure may have reached it.
        Err(e @ (Error::GhMissing | Error::GhLogin | Error::GhRate | Error::GhRefused)) => {
            return Err(e);
        }
        Err(_) => return Ok(json!({"uncertain":true})),
    };
    if matches!(input.action, Merge) && reply["merged"] == false {
        return Err(Error::Forbidden);
    }
    let success = match input.action {
        Merge => reply["merged"] == true,
        Close => reply["state"] == "closed",
        Reopen => reply["state"] == "open",
        _ => reply["id"].is_u64(),
    };
    Ok(json!({"uncertain":!success}))
}

pub async fn handle(Json(input): Json<Write>) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || write(input).map(Json))
        .await
        .map_err(|_| Error::Git)?
}
