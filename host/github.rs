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

fn github_repo(url: &str) -> Option<&str> {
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

fn read(input: Request) -> Result<Response> {
    let root = git::repository(input.project, input.chat, &input.folder)?;
    let url = git::run(&root, &["remote", "get-url", "origin"]).map_err(|_| Error::Invalid)?;
    let repo = github_repo(url.trim()).ok_or(Error::Invalid)?;
    if input.number.is_some() && input.repo.as_deref() != Some(repo) {
        return Err(Error::Stale);
    }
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
