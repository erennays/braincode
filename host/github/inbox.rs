use super::{Location, api, github_repo};
use crate::{
    git,
    workspace::{Error, Result},
};
use axum::Json;
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
pub struct Project {
    project: i64,
    folder: String,
}

fn remote(project: i64, chat: Option<i64>, folder: &str) -> Result<String> {
    let root = git::repository(project, chat, folder)?;
    let url = git::run(&root, &["remote", "get-url", "origin"])?;
    github_repo(url.trim())
        .map(str::to_owned)
        .ok_or(Error::Invalid)
}

pub async fn origin(Json(input): Json<Project>) -> Result<Json<Option<String>>> {
    tokio::task::spawn_blocking(move || Json(remote(input.project, None, &input.folder).ok()))
        .await
        .map_err(|_| Error::Git)
}

pub(super) fn verify(at: &Location) -> Result<()> {
    if remote(at.project, at.chat, &at.folder)? != at.repo {
        return Err(Error::Stale);
    }
    Ok(())
}

pub(super) fn query(at: &Location, query: &str, mut variables: Value) -> Result<Value> {
    verify(at)?;
    let (owner, name) = at.repo.split_once('/').ok_or(Error::Invalid)?;
    variables["owner"] = json!(owner);
    variables["name"] = json!(name);
    let mut reply = api("graphql", json!({"query":query,"variables":variables}))?;
    if !reply["errors"].is_null() || !reply["data"]["repository"].is_object() {
        return Err(Error::Git);
    }
    Ok(reply["data"].take())
}

#[derive(Deserialize)]
#[serde(rename_all = "UPPERCASE")]
enum State {
    Open,
    Closed,
    Merged,
    All,
}

#[derive(Deserialize)]
pub struct Page {
    #[serde(flatten)]
    at: Location,
    issues: bool,
    state: State,
    cursor: Option<String>,
}

fn page(input: Page) -> Result<Value> {
    let states = match input.state {
        State::Open => json!(["OPEN"]),
        State::Closed => json!(["CLOSED"]),
        State::Merged if !input.issues => json!(["MERGED"]),
        State::Merged => return Err(Error::Invalid),
        State::All => Value::Null,
    };
    let (kind, field, extra) = if input.issues {
        ("Issue", "issues", "")
    } else {
        (
            "PullRequest",
            "pullRequests",
            "isDraft additions deletions reviewDecision
          reviewRequests(first:50) { nodes { requestedReviewer { ... on User { login } } } }
          commits(last:1) { nodes { commit { statusCheckRollup { state } } } }",
        )
    };
    let doc = format!("query($owner:String!, $name:String!, $cursor:String, $states:[{kind}State!]) {{
      viewer {{ login }}
      repository(owner:$owner,name:$name) {{
        items:{field}(first:50,after:$cursor,states:$states,orderBy:{{field:UPDATED_AT,direction:DESC}}) {{
          pageInfo {{ hasNextPage endCursor }}
          nodes {{ number state title createdAt updatedAt author {{ login }} comments {{ totalCount }}
            labels(first:100) {{ nodes {{ name }} }} assignees(first:50) {{ nodes {{ login }} }} {extra}
          }}
        }}
      }}
    }}");
    query(
        &input.at,
        &doc,
        json!({"cursor":input.cursor,"states":states}),
    )
}

pub async fn list(Json(input): Json<Page>) -> Result<Json<Value>> {
    tokio::task::spawn_blocking(move || page(input).map(Json))
        .await
        .map_err(|_| Error::Git)?
}
