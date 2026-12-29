use super::{Location, cli, inbox};
use crate::{
    git,
    workspace::{Error, Result},
};
use axum::Json;
use serde::Deserialize;
use serde_json::{Value, json};
use std::process::Stdio;

#[derive(Deserialize)]
pub struct Detail {
    #[serde(flatten)]
    at: Location,
    number: std::num::NonZeroU32,
    issues: bool,
}

const PULL: &str = "
    mergeStateStatus isDraft headRefName baseRefName headRefOid changedFiles additions deletions
    reviewRequests(first:100) { nodes { requestedReviewer { ... on User { login } ... on Team { name } } } }
    latestReviews(first:100) { nodes { author { login } state } }
    commits(last:100) { nodes { commit { oid messageHeadline committedDate author { name } } } }
    tip:commits(last:1) { nodes { commit { statusCheckRollup { contexts(first:100) { nodes {
      ... on CheckRun { name conclusion status detailsUrl }
      ... on StatusContext { context state targetUrl }
    } } } } } }
    timelineItems(last:100,itemTypes:[ISSUE_COMMENT,PULL_REQUEST_REVIEW,CLOSED_EVENT,REOPENED_EVENT,MERGED_EVENT,READY_FOR_REVIEW_EVENT,CONVERT_TO_DRAFT_EVENT]) {
      nodes { __typename
        ... on IssueComment { author { login } body createdAt }
        ... on PullRequestReview { author { login } body createdAt state comments(first:50) { nodes { path line body } } }
        ... on ClosedEvent { actor { login } createdAt }
        ... on ReopenedEvent { actor { login } createdAt }
        ... on MergedEvent { actor { login } createdAt }
        ... on ReadyForReviewEvent { actor { login } createdAt }
        ... on ConvertToDraftEvent { actor { login } createdAt }
      }
    }";

fn read(input: Detail) -> Result<Value> {
    let (field, extra) = if input.issues {
        (
            "issue",
            "comments(last:100) { nodes { author { login } createdAt body } }",
        )
    } else {
        ("pullRequest", PULL)
    };
    let doc = format!(
        "query($owner:String!, $name:String!, $number:Int!) {{
      repository(owner:$owner,name:$name) {{
        mergeCommitAllowed squashMergeAllowed rebaseMergeAllowed
        item:{field}(number:$number) {{
          number state title body updatedAt author {{ login }}
          labels(first:100) {{ nodes {{ name }} }} assignees(first:100) {{ nodes {{ login }} }}
          {extra}
        }}
      }}
    }}"
    );
    let mut data = inbox::query(&input.at, &doc, json!({"number":input.number}))?;
    let mut item = data["repository"]["item"].take();
    if item["number"] != input.number.get() {
        return Err(Error::Stale);
    }
    item["methods"] = super::actions::methods(&data["repository"]);
    Ok(item)
}

pub async fn detail(Json(input): Json<Detail>) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || read(input).map(Json))
        .await
        .map_err(|_| Error::Git)?
}

#[derive(Deserialize)]
pub struct Files {
    #[serde(flatten)]
    at: Location,
    number: std::num::NonZeroU32,
    commit: Option<String>,
    page: u32,
    single: bool,
    blob: Option<String>,
}

pub(super) fn oid(value: &str) -> bool {
    value.len() == 40 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn files(input: Files) -> Result<Value> {
    inbox::verify(&input.at)?;
    if input.page == 0 {
        return Err(Error::Invalid);
    }
    let (endpoint, filter) = if let Some(blob) = input.blob {
        if !oid(&blob) {
            return Err(Error::Invalid);
        }
        (
            format!("git/blobs/{blob}"),
            "{size,content:(.content | gsub(\"\\n\";\"\") | .[:65536])}".to_owned(),
        )
    } else {
        let (path, list) = match input.commit {
            Some(id) if oid(&id) => (format!("commits/{id}"), ".files"),
            Some(_) => return Err(Error::Invalid),
            None => (format!("pulls/{}/files", input.number), "."),
        };
        let count = if input.single { 1 } else { 25 };
        let fields = if input.single {
            "{filename,sha,patch}"
        } else {
            "{filename,previous_filename,status,sha,additions,deletions,patch:(if (.patch|length) <= 12000 then .patch else null end)}"
        };
        (
            format!("{path}?per_page={count}&page={}", input.page),
            format!("{list} | map({fields})"),
        )
    };
    let mut cmd = cli();
    cmd.stderr(Stdio::piped()).args([
        "api",
        "--hostname",
        "github.com",
        &format!("repos/{}/{endpoint}", input.at.repo),
        "--jq",
        &filter,
    ]);
    serde_json::from_str(&git::capture(cmd, 15)?).map_err(|_| Error::Git)
}

pub async fn changes(Json(input): Json<Files>) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || files(input).map(Json))
        .await
        .map_err(|_| Error::Git)?
}
