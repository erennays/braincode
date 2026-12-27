#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod update;

use std::process::Command;
use tauri::{Url, WebviewUrl, WebviewWindowBuilder, webview::NewWindowResponse};

fn pull_link(url: &Url) -> bool {
    let Some(path) = url.as_str().strip_prefix("https://github.com/") else {
        return false;
    };
    let parts: Vec<_> = path.split('/').collect();
    matches!(parts.as_slice(), [owner, repo, "pull", number]
        if [owner, repo].iter().all(|part| !part.is_empty()
            && part.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b)))
        && number.bytes().all(|b| b.is_ascii_digit()) && number.parse::<u32>().is_ok_and(|n| n > 0))
}

fn permitted_link(url: &Url, origin: &Url) -> bool {
    matches!(
        url.as_str(),
        "https://github.com/erennays/braincode"
            | "https://github.com/erennays/braincode/issues/new"
            | "https://github.com/erennays/braincode/releases/latest"
    ) || pull_link(url)
        || (url.origin() == origin.origin()
            && url.path() == "/notices.txt"
            && url.query().is_none()
            && url.fragment().is_none())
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
    let mut trial = braincode::maintenance::desktop_trial()?;
    if trial.as_ref().is_some_and(|trial| trial.interrupted())
        && let Some(previous) = trial.take()
        && previous.activate().is_ok()
    {
        return Ok(());
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![update::install_update])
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
            if let Some(trial) = trial {
                match trial.activate() {
                    Ok(false) => {
                        app.handle().exit(0);
                        return Ok(());
                    }
                    Ok(true) => {}
                    // The host can still show diagnostics. Workspace access stays blocked.
                    Err(error) => eprintln!("{error}"),
                }
            }
            println!("BrainCode desktop is listening at {address}");
            tauri::async_runtime::spawn(async move {
                if let Err(error) = braincode::serve_bound(listener, reader).await {
                    eprintln!("The local host stopped: {error}");
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn external_navigation_is_limited_to_project_links_and_local_notices() {
        let origin = Url::parse("http://127.0.0.1:5090/").unwrap();
        let allowed = |value| permitted_link(&origin.join(value).unwrap(), &origin);
        assert!(allowed("/notices.txt"));
        assert!(allowed(
            "https://github.com/erennays/braincode/releases/latest"
        ));
        assert!(!allowed(
            "https://github.com/other/braincode/releases/latest"
        ));
        assert!(allowed("https://github.com/example/my.repo/pull/42"));
        assert!(!allowed(
            "https://github.com/example/my.repo/pull/42?redirect=evil"
        ));
        assert!(!allowed(
            "https://github.com.evil.com/example/my.repo/pull/42"
        ));
        assert!(allowed("https://github.com/erennays/braincode/issues/new"));
        assert!(!allowed("http://127.0.0.1:5010/notices.txt"));
        assert!(!allowed("https://example.org/notices.txt"));
        assert!(!allowed("https://github.com/erennays/braincode/other"));
    }
}
