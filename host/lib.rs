mod acp;
mod activity;
mod agent;
mod attachments;
mod awake;
mod brain;
mod catalog;
mod checkpoint;
mod claude;
mod cloning;
mod codex;
mod collection;
mod editor;
mod files;
mod folders;
mod git;
mod github;
mod guard;
mod local;
mod mcp;
pub use mcp::relay;
mod history;
pub mod maintenance;
mod outbox;
mod pairing;
mod phone;
mod profiles;
mod questions;
mod reader;
mod relocate;
mod schedule;
mod search;
mod servers;
mod standalone;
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
    response::{Html, IntoResponse, Redirect, Response},
    routing::{get, post},
};
use serde::Serialize;
use std::env;
use std::io;
use std::net::{SocketAddr, TcpListener};
use std::time::Duration;
use tokio::sync::watch;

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

async fn check_origin(
    port: u16,
    phone: Option<&phone::Access>,
    request: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let host = request
        .headers()
        .get(header::HOST)
        .and_then(|v| v.to_str().ok());
    let host = host.ok_or(StatusCode::FORBIDDEN)?;
    let scheme = if local::accepts_host(host, port) {
        "http"
    } else if phone.is_some_and(|access| access.accepts(host)) {
        "https"
    } else {
        return Err(StatusCode::FORBIDDEN);
    };
    let post = request.method() == axum::http::Method::POST;
    if post || request.headers().contains_key(header::ORIGIN) {
        let origin = request
            .headers()
            .get(header::ORIGIN)
            .and_then(|v| v.to_str().ok());
        if origin != Some(format!("{scheme}://{host}").as_str())
            || request.headers().get_all(header::ORIGIN).iter().count() != 1
            || post && !request.headers().contains_key("x-braincode-client")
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
    serve_bound(listener, bind(Some("0"))?, None, agent::Pool::new()).await
}

async fn start_workers(agents: &agent::Pool) {
    let pool = agents.clone();
    let _ = tokio::task::spawn_blocking(move || {
        mcp::cleanup();
        if let Ok(rows) = folders::data_dir().and_then(|dir| maintenance::recover(&dir)) {
            agent::reconnect(&pool, rows);
        }
    })
    .await;
    schedule::start(agents);
    agent::idle::start(agents).await;
    awake::start(agents);
    agents.every(Duration::from_secs(5), agent::Pool::renew);
}

fn reader_page() -> String {
    include_str!("../dist/index.html")
        .replace("initial-scale=1", "initial-scale=1, viewport-fit=cover")
        .replace(
            "</head>",
            r#"<link rel="manifest" href="/reader.webmanifest">
        <link rel="apple-touch-icon" href="/icon-192.png"></head>"#,
        )
}

async fn probe(address: SocketAddr, path: &str) -> io::Result<()> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut socket = tokio::net::TcpStream::connect(address).await?;
    let request = format!("GET {path} HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n");
    socket.write_all(request.as_bytes()).await?;
    let mut response = Vec::new();
    socket.take(16384).read_to_end(&mut response).await?;
    let expected = if path == "/pair" {
        reader_page()
    } else {
        include_str!("../dist/index.html").to_owned()
    };
    if !response.starts_with(b"HTTP/1.1 200 ") || !response.ends_with(expected.as_bytes()) {
        return Err(io::Error::other("Unexpected startup response"));
    }
    Ok(())
}

async fn ready(
    mut server: std::pin::Pin<&mut impl Future<Output = io::Result<()>>>,
    owner: SocketAddr,
    guest: SocketAddr,
    timeout: Duration,
) -> io::Result<()> {
    tokio::select! {
        biased;
        result = &mut server => result.and(Err(io::Error::other("Host exited during startup"))),
        result = tokio::time::timeout(timeout, async {
            probe(owner, "/").await?;
            probe(guest, "/pair").await
        }) => result?,
    }
}

#[derive(Clone)]
pub struct DesktopHost(agent::Pool);

impl DesktopHost {
    pub fn data_dir() -> io::Result<std::path::PathBuf> {
        folders::data_dir().map_err(|_| io::Error::other("Missing application data directory"))
    }

    pub fn start() -> Self {
        Self(agent::Pool::new())
    }
    pub fn running(&self) -> usize {
        self.0.running()
    }
    pub fn stop(&self) {
        self.0.shutdown()
    }

    pub async fn serve(
        self,
        listener: TcpListener,
        reader: TcpListener,
        trial: Option<maintenance::Trial>,
    ) -> io::Result<()> {
        serve_bound(listener, reader, trial, self.0).await
    }
}

async fn serve_bound(
    listener: TcpListener,
    reader: TcpListener,
    trial: Option<maintenance::Trial>,
    agents: agent::Pool,
) -> io::Result<()> {
    let Some(trial) = trial else {
        start_workers(&agents).await;
        return routes(listener, reader, agents, None).await;
    };
    let (Ok(owner), Ok(guest)) = (listener.local_addr(), reader.local_addr()) else {
        return trial.restore();
    };
    let (release, waiting) = watch::channel(false);
    let server = routes(listener, reader, agents.clone(), Some(waiting));
    tokio::pin!(server);
    let readiness = ready(server.as_mut(), owner, guest, Duration::from_secs(10)).await;
    let failed = readiness.is_err();
    match trial.activate(readiness) {
        Err(error) if failed => return Err(error),
        Ok(false) => return Ok(()),
        Ok(true) => start_workers(&agents).await,
        // Keep diagnostics available when the runtime or database failed verification.
        Err(error) => eprintln!("{error}"),
    }
    release.send_replace(true);
    server.await
}

// During a trial only the two static entry pages may respond before activation.
fn guarded(router: Router, waiting: Option<watch::Receiver<bool>>, page: &'static str) -> Router {
    let Some(waiting) = waiting else {
        return router;
    };
    router.layer(middleware::from_fn(move |request: Request, next: Next| {
        let mut waiting = waiting.clone();
        async move {
            if !(request.method() == axum::http::Method::GET && request.uri().path() == page)
                && waiting.wait_for(|ready| *ready).await.is_err()
            {
                return StatusCode::SERVICE_UNAVAILABLE.into_response();
            }
            next.run(request).await
        }
    }))
}

async fn routes(
    listener: TcpListener,
    reader: TcpListener,
    agents: agent::Pool,
    waiting: Option<watch::Receiver<bool>>,
) -> io::Result<()> {
    let bound = listener.local_addr()?;
    let reader = tokio::net::TcpListener::from_std(reader)?;
    let address = reader.local_addr()?;
    let listener = tokio::net::TcpListener::from_std(listener)?;
    let terminals = terminal::Pool::default();

    let access = phone::Access::new(address.port(), waiting.clone());
    let owner_access = access.clone();
    let assets = Router::new()
        .route(
            "/inter-latin-ext-wght-normal.woff2",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "font/woff2")],
                    &include_bytes!("../dist/inter-latin-ext-wght-normal.woff2")[..],
                )
            }),
        )
        .route(
            "/inter-latin-wght-normal.woff2",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "font/woff2")],
                    &include_bytes!("../dist/inter-latin-wght-normal.woff2")[..],
                )
            }),
        )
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
        .route("/pair", get(async || Html(reader_page())))
        .route(
            "/reader.webmanifest",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "application/manifest+json")],
                    include_str!("../web/reader.webmanifest"),
                )
            }),
        )
        .route(
            "/icon-192.png",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "image/png")],
                    &include_bytes!("../desktop/icons/192x192.png")[..],
                )
            }),
        )
        .route(
            "/icon-512.png",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "image/png")],
                    &include_bytes!("../desktop/icons/512x512.png")[..],
                )
            }),
        )
        .merge(pairing::client_routes(agents.clone()))
        .layer(middleware::from_fn(move |request, next| {
            let access = access.clone();
            async move { check_origin(address.port(), Some(&access), request, next).await }
        }));
    let app = assets
        .route("/", get(async || Html(include_str!("../dist/index.html"))))
        .route(
            "/InvitationCode.js",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../dist/InvitationCode.js"),
                )
            }),
        )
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
            "/lazy.js",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../dist/lazy.js"),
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
        .route("/api/phone", post(phone::handle).with_state(owner_access))
        .route("/api/host", get(info))
        .route(
            "/api/idle",
            post(agent::idle::handle).with_state(agents.clone()),
        )
        .route(
            "/api/activity",
            post(agent::sidebar::poll).with_state(agents.clone()),
        )
        .route(
            "/api/questions",
            post(agent::pending_questions).with_state(agents.clone()),
        )
        .route(
            "/api/schedules",
            post(schedule::handle).with_state(agents.clone()),
        )
        .route("/api/profiles", post(profiles::handle))
        .route("/api/skills", post(catalog::handle))
        .route("/api/mcp", post(mcp::handle))
        .route("/api/collection", post(collection::handle))
        .route("/api/checkpoint", post(checkpoint::handle))
        .route(
            "/api/compare",
            post(agent::compare::handle).with_state((agents.clone(), terminals.clone())),
        )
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
        .route("/api/shelf", post(outbox::shelf))
        .route("/api/attachment", post(attachments::handle))
        .route(
            "/api/servers",
            post(servers::list).with_state((
                agents.clone(),
                terminals.clone(),
                bound.port(),
                address.port(),
            )),
        )
        .route(
            "/api/workspace",
            post(workspace::workspace)
                .layer(DefaultBodyLimit::max(attachments::MAX_REQUEST))
                .with_state((agents, terminals.clone())),
        )
        .route(
            "/api/terminal",
            post(terminal::handle).with_state(terminals),
        )
        .route("/api/brain", post(brain::handle))
        .route("/api/files", post(files::handle))
        .route(
            "/api/files/write",
            post(files::write).layer(DefaultBodyLimit::max(files::MAX_WRITE)),
        )
        .route("/api/git", post(git::handle))
        .route("/api/github/action", post(github::actions::handle))
        .route("/api/github/detail", post(github::detail::detail))
        .route("/api/github/changes", post(github::detail::changes))
        .route("/api/github/origin", post(github::inbox::origin))
        .route("/api/github/list", post(github::inbox::list))
        .route("/api/github", post(github::handle))
        .route("/api/github/source", post(github::source))
        .route("/api/github/create", post(github::create))
        .route("/api/worktrees", post(worktree::handle))
        .route("/api/git/write", post(git::write))
        .route("/api/editor", post(editor::handle))
        .route("/api/brief", post(agent::brief::handle))
        .route("/api/preferences", post(awake::handle))
        .route("/api/usage", post(usage::handle))
        .route("/api/usage-history", post(history::handle))
        .route("/api/search", post(search::messages))
        .route("/api/clone", post(cloning::handle))
        .route("/api/folders", post(workspace::browse))
        .route("/notices.txt", get(async || include_str!("../NOTICES.txt")))
        .layer(middleware::from_fn(move |request, next| {
            check_origin(bound.port(), None, request, next)
        }));
    let app = guarded(app, waiting.clone(), "/");
    let guest = guarded(guest, waiting, "/pair");
    tokio::select! {
        result = axum::serve(listener, app) => result,
        result = axum::serve(reader, guest) => result,
    }
}
