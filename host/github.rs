pub mod actions;
pub mod detail;
pub mod inbox;
use crate::{
    git,
    workspace::{Error, Result},
};
use axum::Json;
use serde::{Deserialize, Serialize};
use std::process::{Command, Stdio};

#[derive(Deserialize)]
pub struct Request {
    project: i64,
    chat: Option<i64>,
    folder: String,
    number: Option<u32>,
    repo: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Pull {
    number: u32,
    title: String,
    is_draft: bool,
    author: Option<Author>,
    state: Option<String>,
    body: Option<String>,
    head_ref_name: Option<String>,
    base_ref_name: Option<String>,
    head_ref_oid: Option<String>,
    status_check_rollup: Option<Vec<Check>>,
}

#[derive(Serialize, Deserialize)]
struct Author {
    login: String,
}

#[derive(Serialize, Deserialize)]
struct Check {
    name: Option<String>,
    context: Option<String>,
    conclusion: Option<String>,
    status: Option<String>,
    state: Option<String>,
}

#[derive(Serialize)]
pub struct Response {
    repo: String,
    pulls: Vec<Pull>,
}

pub(crate) fn github_repo(url: &str) -> Option<&str> {
    let path = [
        "https://github.com/",
        "git@github.com:",
        "ssh://git@github.com/",
    ]
    .into_iter()
    .find_map(|prefix| url.strip_prefix(prefix))?
    .trim_end_matches('/');
    let path = path.strip_suffix(".git").unwrap_or(path);
    let (owner, repo) = path.split_once('/')?;
    let valid = |s: &str| {
        !matches!(s, "" | "." | "..")
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
    };
    (valid(owner) && valid(repo)).then_some(path)
}

pub(crate) fn cli() -> Command {
    let mut cmd = Command::new("gh");
    cmd.env("GH_PROMPT_DISABLED", "1")
        .env("GH_NO_UPDATE_NOTIFIER", "1")
        .env("GH_HOST", "github.com")
        .env_remove("GH_REPO")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd
}

fn read(input: Request) -> Result<Response> {
    let root = git::repository(input.project, input.chat, &input.folder)?;
    let url = git::run(&root, &["remote", "get-url", "origin"]).map_err(|_| Error::Invalid)?;
    let repo = github_repo(url.trim()).ok_or(Error::Invalid)?;
    if input.number.is_some() && input.repo.as_deref() != Some(repo) {
        return Err(Error::Stale);
    }
    let mut cmd = cli();
    cmd.arg("pr");
    match input.number {
        Some(0) => return Err(Error::Invalid),
        Some(n) => {
            cmd.arg("view")
                .arg(n.to_string())
                .arg("--json")
                .arg(concat!(
                    "number,title,isDraft,author,state,body,",
                    "headRefName,baseRefName,headRefOid,statusCheckRollup"
                ));
        }
        None => {
            cmd.args([
                "list",
                "--state",
                "open",
                "--limit",
                "30",
                "--json",
                "number,title,isDraft,author",
            ]);
        }
    }
    cmd.arg("--repo").arg(format!("github.com/{repo}"));
    let output = git::capture(cmd, 15)?;
    let pulls = if input.number.is_some() {
        vec![serde_json::from_str(&output).map_err(|_| Error::Git)?]
    } else {
        serde_json::from_str(&output).map_err(|_| Error::Git)?
    };
    Ok(Response {
        repo: repo.into(),
        pulls,
    })
}

pub async fn handle(Json(input): Json<Request>) -> Result<Json<Response>> {
    tokio::task::spawn_blocking(move || read(input).map(Json))
        .await
        .map_err(|_| Error::Git)?
}

#[derive(Deserialize)]
pub struct Location {
    project: i64,
    chat: Option<i64>,
    folder: String,
    repo: String,
}

#[derive(Serialize, Deserialize, PartialEq, Debug)]
pub struct Source {
    head: String,
    oid: String,
}

#[derive(Serialize)]
pub struct Options {
    source: Source,
    base: String,
}

#[derive(Deserialize)]
pub struct Proposal {
    #[serde(flatten)]
    location: Location,
    source: Source,
    base: String,
    title: String,
    body: String,
    draft: bool,
    confirmed: bool,
}

fn api(endpoint: &str, payload: serde_json::Value) -> Result<serde_json::Value> {
    request("POST", endpoint, payload)
}

fn request(method: &str, endpoint: &str, payload: serde_json::Value) -> Result<serde_json::Value> {
    let mut cmd = cli();
    cmd.stderr(Stdio::piped()).args([
        "api",
        "--hostname",
        "github.com",
        "--method",
        method,
        endpoint,
        "--input",
        "-",
    ]);
    let bytes = serde_json::to_vec(&payload).map_err(|_| Error::Invalid)?;
    let output = git::capture_with_input(cmd, 15, Some(bytes))?;
    serde_json::from_str(&output).map_err(|_| Error::Git)
}

fn local(location: &Location) -> Result<Source> {
    let root = git::repository(location.project, location.chat, &location.folder)?;
    let url = git::run(&root, &["remote", "get-url", "origin"])?;
    if github_repo(url.trim()) != Some(&location.repo) {
        return Err(Error::Stale);
    }
    let head = git::run(&root, &["branch", "--show-current"])?;
    let head = head.trim_end();
    if head.is_empty() {
        return Err(Error::Invalid);
    }
    let oid = git::run(&root, &["rev-parse", "--verify", "HEAD"]).map_err(|_| Error::Invalid)?;
    Ok(Source {
        head: head.into(),
        oid: oid.trim().into(),
    })
}

fn inspect(location: &Location, expected: Option<&Source>) -> Result<Options> {
    let source = local(location)?;
    if expected.is_some_and(|reviewed| reviewed != &source) {
        return Err(Error::Stale);
    }
    let (owner, name) = location.repo.split_once('/').ok_or(Error::Invalid)?;
    let result = api(
        "graphql",
        serde_json::json!({
            "query": "query($owner:String!, $name:String!, $head:String!) {
            repository(owner:$owner, name:$name) {
                defaultBranchRef { name }
                ref(qualifiedName:$head) { target { oid } }
            }
        }",
            "variables": { "owner": owner, "name": name, "head": format!("refs/heads/{}", source.head) }
        }),
    )?;
    let repo = &result["data"]["repository"];
    if !result["errors"].is_null() || !repo.is_object() {
        return Err(Error::Git);
    }
    if repo["ref"]["target"]["oid"].as_str() != Some(&source.oid) {
        return Err(Error::Stale);
    }
    let base = repo["defaultBranchRef"]["name"]
        .as_str()
        .ok_or(Error::Git)?;
    Ok(Options {
        source,
        base: base.into(),
    })
}

fn publish(input: Proposal) -> Result<u32> {
    let title = input.title.trim();
    if !input.confirmed
        || title.is_empty()
        || title.contains(['\r', '\n', '\0'])
        || title.chars().count() > 256
        || input.body.chars().count() > 65536
        || input.base.is_empty()
        || input.base == input.source.head
        || input.base.starts_with('-')
        || input.base.contains(':')
    {
        return Err(Error::Invalid);
    }
    let location = &input.location;
    inspect(location, Some(&input.source))?;
    if local(location)? != input.source {
        return Err(Error::Stale);
    }
    let result = api(
        &format!("repos/{}/pulls", location.repo),
        serde_json::json!({
            "head": input.source.head, "base": input.base, "title": title,
            "body": input.body, "draft": input.draft
        }),
    )?;
    result["number"]
        .as_u64()
        .and_then(|n| u32::try_from(n).ok())
        .filter(|n| *n > 0)
        .ok_or(Error::Git)
}

pub async fn source(Json(input): Json<Location>) -> Result<Json<Options>> {
    tokio::task::spawn_blocking(move || inspect(&input, None).map(Json))
        .await
        .map_err(|_| Error::Git)?
}

pub async fn create(Json(input): Json<Proposal>) -> Result<Json<u32>> {
    tokio::task::spawn_blocking(move || publish(input).map(Json))
        .await
        .map_err(|_| Error::Git)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_github_origins_without_credentials_or_extra_segments() {
        for url in [
            "https://github.com/org/repo.git",
            "git@github.com:org/repo",
            "ssh://git@github.com/org/repo.git/",
        ] {
            assert_eq!(github_repo(url), Some("org/repo"));
        }
        for url in [
            "https://github.com.example/org/repo",
            "https://token@github.com/org/repo",
            "git@github.com:org/../repo",
            "https://github.com/org/repo?x",
        ] {
            assert_eq!(github_repo(url), None);
        }
    }
}
