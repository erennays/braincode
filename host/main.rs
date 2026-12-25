mod local;

use axum::{
    Json, Router,
    extract::Request,
    http::{StatusCode, header},
    middleware::{self, Next},
    response::{Html, Response},
    routing::get,
};
use serde::Serialize;
use std::env;
use tokio::net::TcpListener;

#[derive(Serialize)]
struct HostInfo {
    version: &'static str,
    platform: &'static str,
    architecture: &'static str,
}

async fn info() -> Json<HostInfo> {
    Json(HostInfo {
        version: env!("CARGO_PKG_VERSION"),
        platform: env::consts::OS,
        architecture: env::consts::ARCH,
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
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    headers.insert(header::CONTENT_SECURITY_POLICY, header::HeaderValue::from_static(
        "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
    ));
    Ok(response)
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let address = local::bind_address(env::var("BRAINCODE_PORT").ok().as_deref())?;
    let listener = TcpListener::bind(address).await?;
    let bound = listener.local_addr()?;
    let app = Router::new()
        .route("/", get(async || Html(include_str!("../dist/index.html"))))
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
            "/app.css",
            get(async || {
                (
                    [(header::CONTENT_TYPE, "text/css")],
                    include_str!("../dist/app.css"),
                )
            }),
        )
        .route("/api/host", get(info))
        .route("/notices.txt", get(async || include_str!("../NOTICES.txt")))
        .layer(middleware::from_fn(move |request, next| {
            local_only(bound.port(), request, next)
        }));
    println!("BrainCode is listening at http://{bound}");
    axum::serve(listener, app).await?;
    Ok(())
}
