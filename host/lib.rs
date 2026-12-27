mod acp;
mod activity;
mod agent;
mod attachments;
mod brain;
mod catalog;
mod checkpoint;
mod claude;
mod codex;
mod editor;
mod files;
mod folders;
mod git;
mod github;
mod guard;
mod local;
pub mod maintenance;
mod outbox;
mod pairing;
mod questions;
mod reader;
mod schedule;
mod search;
mod terminal;
mod transport;
mod usage;
mod workspace;
mod worktree;

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Request},
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{Html, Redirect, Response},
    routing::{get, post},
};
use serde::Serialize;
use std::env;
use std::io;
use std::net::TcpListener;

#[derive(Serialize)]
struct HostInfo {
    version: &'static str,
    platform: &'static str,
    architecture: &'static str,
    name: Option<String>,
    update: Option<maintenance::Outcome>,
}

fn computer_name() -> Option<String> {
    let name = if cfg!(target_os = "linux") {
        std::fs::read_to_string("/proc/sys/kernel/hostname").ok()
    } else {
        env::var("COMPUTERNAME").ok()
    };
    name.map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
}

async fn info() -> Json<HostInfo> {
    Json(HostInfo {
        version: env!("CARGO_PKG_VERSION"),
        platform: env::consts::OS,
        architecture: env::consts::ARCH,
        name: computer_name(),
        update: tokio::task::spawn_blocking(maintenance::report)
            .await
            .ok()
            .flatten(),
    })
}

async fn local_only(port: u16, request: Request, next: Next) -> Result<Response, StatusCode> {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok());
    if !host.is_some_and(|host| local::accepts_host(host, port)) {
        return Err(StatusCode::FORBIDDEN);
    }
    if request.method() == axum::http::Method::POST {
        let origin = request
            .headers()
            .get(header::ORIGIN)
            .and_then(|v| v.to_str().ok());
        if origin != Some(format!("http://{}", host.unwrap_or_default()).as_str())
            || !request.headers().contains_key("x-braincode-client")
        {
            return Err(StatusCode::FORBIDDEN);
        }
    }
    let owner = request.uri().path() == "/";
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        header::HeaderValue::from_static("no-referrer"),
    );
    let policy = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'";
    let policy = if owner {
        header::HeaderValue::from_str(&format!("{policy}; connect-src 'self' https://api.github.com/repos/erennays/braincode/releases/latest")).unwrap()
    } else {
        header::HeaderValue::from_static(policy)
    };
    headers.insert(header::CONTENT_SECURITY_POLICY, policy);
    Ok(response)
}

pub fn bind(port: Option<&str>) -> io::Result<TcpListener> {
    let address = local::bind_address(port)
        .map_err(|message| io::Error::new(io::ErrorKind::InvalidInput, message))?;
    let listener = TcpListener::bind(address)?;
    listener.set_nonblocking(true)?;
    Ok(listener)
}

pub async fn serve(listener: TcpListener) -> io::Result<()> {
    serve_bound(listener, bind(Some("0"))?).await
}

pub async fn serve_bound(listener: TcpListener, reader: TcpListener) -> io::Result<()> {
    let bound = listener.local_addr()?;
    let reader = tokio::net::TcpListener::from_std(reader)?;
    let address = reader.local_addr()?;
    let listener = tokio::net::TcpListener::from_std(listener)?;
    let agents = agent::Pool::new();
    let pool = agents.clone();
    let _ = tokio::task::spawn_blocking(move || {
        if let Ok(rows) = folders::data_dir().and_then(|dir| maintenance::recover(&dir)) {
            agent::reconnect(&pool, rows);
        }
    })
    .await;
    schedule::start(&agents);
    let terminals = terminal::Pool::default();

    let assets = Router::new()
        .route(
            "/braincode.png",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "image/png")],
                    &include_bytes!("../desktop/icons/128x128.png")[..],
                )
            }),
        )
        .route(
            "/app.js",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../dist/app.js"),
                )
            }),
        )
        .route(
            "/Syntax.js",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../dist/Syntax.js"),
                )
            }),
        )
        .route(
            "/app.css",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/css")],
                    include_str!("../dist/app.css"),
                )
            }),
        );
    let guest = assets
        .clone()
        .route(
            "/pair",
            get(async || Html(include_str!("../dist/index.html"))),
        )
        .merge(pairing::client_routes())
        .layer(middleware::from_fn(move |request, next| {
            local_only(address.port(), request, next)
        }));
    let app = assets
        .route("/", get(async || Html(include_str!("../dist/index.html"))))
        .route(
            "/TerminalPanel.js",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../dist/TerminalPanel.js"),
                )
            }),
        )
        .route(
            "/pair",
            get(async move || Redirect::temporary(&format!("http://{address}/pair"))),
        )
        .route(
            "/api/devices",
            post(pairing::admin).with_state(address.port()),
        )
        .route("/api/host", get(info))
        .route(
            "/api/questions",
            post(agent::pending_questions).with_state(agents.clone()),
        )
        .route(
            "/api/schedules",
            post(schedule::handle).with_state(agents.clone()),
        )
        .route("/api/skills", post(catalog::handle))
        .route("/api/checkpoint", post(checkpoint::handle))
        .route(
            "/api/agent",
            post(agent::handle)
                .with_state(agents.clone())
                .layer(DefaultBodyLimit::max(attachments::MAX_REQUEST)),
        )
        .route(
            "/api/draft",
            post(outbox::draft).layer(DefaultBodyLimit::max(attachments::MAX_REQUEST)),
        )
        .route("/api/attachment", post(attachments::handle))
        .route(
            "/api/workspace",
            post(workspace::workspace).with_state((agents, terminals.clone())),
        )
        .route(
            "/api/terminal",
            post(terminal::handle).with_state(terminals),
        )
        .route("/api/brain", post(brain::handle))
        .route("/api/files", post(files::handle))
        .route("/api/git", post(git::handle))
        .route("/api/github", post(github::handle))
        .route("/api/github/source", post(github::source))
        .route("/api/github/create", post(github::create))
        .route("/api/worktrees", post(worktree::handle))
        .route("/api/git/write", post(git::write))
        .route("/api/editor", post(editor::handle))
        .route("/api/usage", post(usage::handle))
        .route("/api/search", post(search::messages))
        .route("/api/folders", post(workspace::browse))
        .route("/notices.txt", get(async || include_str!("../NOTICES.txt")))
        .layer(middleware::from_fn(move |request, next| {
            local_only(bound.port(), request, next)
        }));
    tokio::select! {
        result = axum::serve(listener, app) => result,
        result = axum::serve(reader, guest) => result,
    }
}
