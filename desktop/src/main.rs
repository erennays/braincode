#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
mod accessibility;
mod tray;
mod update;

use std::process::Command;
use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse};

fn permitted_link(url: &Url, origin: &Url) -> bool {
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if url.origin() == origin.origin() {
        return url.path() == "/notices.txt" && url.query().is_none() && url.fragment().is_none();
    }
    if url.scheme() == "http" && url.host_str() == Some("localhost") {
        return url.path() == "/"
            && url.query().is_none()
            && url.fragment().is_none()
            && url.port_or_known_default() != origin.port_or_known_default();
    }
    let Some(host) = url.host_str().filter(|_| url.scheme() == "https") else {
        return false;
    };
    let host = host.trim_end_matches('.');
    match host
        .trim_matches(['[', ']'])
        .parse::<std::net::IpAddr>()
        .map(|ip| ip.to_canonical())
    {
        Ok(std::net::IpAddr::V4(ip)) => {
            !(ip.is_loopback() || ip.is_private() || ip.is_link_local() || ip.is_unspecified())
        }
        Ok(std::net::IpAddr::V6(ip)) => {
            !(ip.is_loopback()
                || ip.is_unique_local()
                || ip.is_unicast_link_local()
                || ip.is_unspecified())
        }
        Err(_) => {
            !host.is_empty()
                && host != "localhost"
                && !host.ends_with(".localhost")
                && !host.ends_with(".local")
        }
    }
}

fn open_link(url: &Url) {
    #[cfg(target_os = "linux")]
    let mut command = Command::new("xdg-open");
    #[cfg(target_os = "macos")]
    let mut command = Command::new("open");
    #[cfg(target_os = "windows")]
    let mut command = {
        let mut command = Command::new("rundll32.exe");
        command.arg("url.dll,FileProtocolHandler");
        command
    };
    let url = url.to_string();
    std::thread::spawn(move || {
        if !command
            .arg(url)
            .status()
            .is_ok_and(|status| status.success())
        {
            eprintln!("Could not open the link in the default browser.");
        }
    });
}

fn main() -> tauri::Result<()> {
    if braincode::relay() {
        return Ok(());
    }
    #[cfg(target_os = "linux")]
    accessibility::prepare();
    let dir = braincode::DesktopHost::data_dir()?;
    let restoring = std::env::current_exe()?.starts_with(dir.join("backups"));
    let Some(instance) = tray::Instance::acquire(dir, restoring)? else {
        return Ok(());
    };
    let mut trial = braincode::maintenance::desktop_trial()?;
    if trial.as_ref().is_some_and(|trial| trial.interrupted())
        && let Some(previous) = trial.take()
        && previous.restore().is_ok()
    {
        return Ok(());
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            update::install_update,
            tray::tray_settings
        ])
        .setup(move |app| {
            let prepare = || -> Result<_, Box<dyn std::error::Error>> {
                // A stable origin preserves device preferences. Never attach to an unknown listener.
                let listener = match braincode::bind(Some("4318")) {
                    Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => {
                        braincode::bind(Some("0"))?
                    }
                    result => result?,
                };
                let reader = braincode::bind(Some("0"))?;
                let url = Url::parse(&format!("http://{}/", listener.local_addr()?))?;
                let home = url.clone();
                let address = url.clone();
                let window =
                    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(url.clone()))
                        .initialization_script(if update::package().is_some() {
                            "window.__BRAINCODE_UPDATER__ = true"
                        } else {
                            ""
                        })
                        .title("BrainCode")
                        .inner_size(1120.0, 800.0)
                        .min_inner_size(360.0, 480.0)
                        // The page draws the title bar. macOS keeps its native one.
                        .decorations(cfg!(target_os = "macos"))
                        // Dropped files belong to the page, not to the native shell.
                        .disable_drag_drop_handler()
                        .on_navigation(move |target| target == &home)
                        .on_new_window(move |target, _| {
                            if permitted_link(&target, &url) {
                                open_link(&target);
                            }
                            NewWindowResponse::Deny
                        })
                        .build()?;
                tray::setup(window, instance);
                Ok((listener, reader, address))
            };
            let (listener, reader, address) = match prepare() {
                Ok(bound) => bound,
                Err(error) => {
                    if let Some(trial) = trial {
                        trial.restore()?;
                        app.handle().exit(0);
                        return Ok(());
                    }
                    return Err(error);
                }
            };
            let host = braincode::DesktopHost::start();
            app.manage(host.clone());
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                match host.serve(listener, reader, trial).await {
                    Ok(()) => handle.exit(0),
                    Err(error) => eprintln!("The local host stopped: {error}"),
                }
            });
            println!("BrainCode desktop is listening at {address}");
            Ok(())
        })
        .run(tauri::generate_context!())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_navigation_is_limited_to_public_https_and_local_notices() {
        let origin = Url::parse("http://127.0.0.1:5090/").unwrap();
        let allowed = |value| permitted_link(&origin.join(value).unwrap(), &origin);
        assert!(allowed("/notices.txt"));
        assert!(allowed("http://localhost:8080/"));
        assert!(!allowed("http://localhost:5090/"));
        assert!(!allowed("http://localhost:8080/private"));
        assert!(allowed("https://example.org/path?q=1"));
        for url in [
            "/notices.txt?x",
            "/notices.txt#x",
            "/",
            "http://example.org",
            "https://user:pass@example.org",
            "https://user@example.org",
            "https://localhost.",
            "https://a.localhost",
            "https://127.1",
            "https://10.0.1.1",
            "https://192.168.1.2",
            "https://172.16.1.2",
            "https://169.254.1.1",
            "https://[::1]",
            "https://[::ffff:127.0.0.1]",
            "https://[fc00::2]",
            "https://[fe80::1]",
            "file:///test",
            "javascript:void(0)",
            "data:,hi",
            "custom://foo",
        ] {
            assert!(!allowed(url), "{url}");
        }
        assert!(allowed(
            "https://github.com/erennays/braincode/releases/latest"
        ));
        assert!(allowed(
            "https://github.com/other/braincode/releases/latest"
        ));
        assert!(allowed("https://github.com/example/my.repo/pull/42"));
        assert!(allowed(
            "https://github.com/example/my.repo/pull/42?redirect=evil"
        ));
        assert!(allowed(
            "https://github.com.evil.com/example/my.repo/pull/42"
        ));
        assert!(allowed("https://github.com/erennays/braincode/issues/new"));
        assert!(!allowed("http://127.0.0.1:5010/notices.txt"));
        assert!(allowed("https://example.org/notices.txt"));
        assert!(allowed("https://github.com/erennays/braincode/other"));
    }
}
