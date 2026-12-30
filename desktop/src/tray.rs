use std::{
    fs::{self, File},
    io,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst},
    time::Duration,
};
use tauri::{
    AppHandle, Manager, WebviewWindow,
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
};

pub struct Instance {
    _lock: File,
    dir: PathBuf,
}

impl Instance {
    pub fn acquire(dir: PathBuf, restoring: bool) -> io::Result<Option<Self>> {
        fs::create_dir_all(&dir)?;
        let file = File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(dir.join("desktop.lock"))?;
        // A verified rollback starts the previous binary just before this one exits.
        if restoring {
            file.lock()?;
        } else if let Err(error) = file.try_lock() {
            match error {
                fs::TryLockError::WouldBlock => {
                    fs::write(dir.join("desktop.open"), [])?;
                    return Ok(None);
                }
                fs::TryLockError::Error(e) => return Err(e),
            }
        }
        Ok(Some(Self { _lock: file, dir }))
    }
}

struct Tray {
    dir: PathBuf,
    menu: Option<(MenuItem<tauri::Wry>, MenuItem<tauri::Wry>)>,
    ready: AtomicBool,
    enabled: AtomicBool,
    pending: AtomicUsize,
    exiting: AtomicBool,
}

#[cfg(target_os = "linux")]
fn watcher() -> bool {
    std::process::Command::new("gdbus")
        .args([
            "call",
            "--session",
            "--timeout",
            "1",
            "--dest",
            "org.freedesktop.DBus",
            "--object-path",
            "/org/freedesktop/DBus",
            "--method",
            "org.freedesktop.DBus.NameHasOwner",
            "org.kde.StatusNotifierWatcher",
        ])
        .output()
        .is_ok_and(|r| r.status.success() && r.stdout.trim_ascii() == b"(true,)")
}

#[cfg(not(target_os = "linux"))]
fn watcher() -> bool {
    true
}

fn show(window: &WebviewWindow) {
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
    let _ = window.eval("window.dispatchEvent(new Event('braincode-show'))");
}

fn quit(app: &AppHandle) {
    if app.state::<Tray>().exiting.swap(true, SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        app.state::<braincode::DesktopHost>().stop();
        app.exit(0);
    });
}

fn menu(app: &AppHandle) -> tauri::Result<(MenuItem<tauri::Wry>, MenuItem<tauri::Wry>)> {
    let open = MenuItem::with_id(app, "open", "Open", true, None::<&str>)?;
    let exit = MenuItem::with_id(app, "quit", "Quit completely", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &exit])?;
    let icon = app
        .default_window_icon()
        .ok_or_else(|| io::Error::other("Missing application icon"))?
        .clone();
    TrayIconBuilder::with_id("braincode")
        .icon(icon)
        .tooltip("BrainCode")
        .menu(&menu)
        .on_menu_event(|app, event| {
            let Some(window) = app.get_webview_window("main") else {
                return;
            };
            match event.id().as_ref() {
                "open" => show(&window),
                "quit" => {
                    let count = app.state::<braincode::DesktopHost>().running();
                    if count == 0 {
                        quit(app);
                        return;
                    }
                    show(&window);
                    app.state::<Tray>().pending.store(count, SeqCst);
                    let _ = window.eval(format!(
                        "window.dispatchEvent(new CustomEvent('braincode-quit',{{detail:{count}}}))"
                    ));
                }
                _ => (),
            }
        })
        .build(app)?;
    Ok((open, exit))
}

fn keep(enabled: bool, created: bool, exiting: bool, available: impl FnOnce() -> bool) -> bool {
    enabled && created && !exiting && available()
}

impl Tray {
    fn keep(&self) -> bool {
        keep(
            self.enabled.load(SeqCst),
            self.menu.is_some() && self.ready.load(SeqCst),
            self.exiting.load(SeqCst),
            watcher,
        )
    }
}

fn hide(window: &WebviewWindow) -> tauri::Result<()> {
    window.eval("window.dispatchEvent(new Event('braincode-hide'))")?;
    window.hide()
}

#[tauri::command]
pub fn tray_settings(
    window: WebviewWindow,
    language: Option<String>,
    enabled: Option<bool>,
    action: Option<String>,
) -> Result<bool, ()> {
    let tray = window.state::<Tray>();
    if let (Some(language), Some((open, exit))) = (language, &tray.menu) {
        tray.ready.store(true, SeqCst);
        let tr = language == "tr";
        let _ = open.set_text(if tr { "Aç" } else { "Open" });
        let _ = exit.set_text(if tr {
            "Tamamen kapat"
        } else {
            "Quit completely"
        });
    }
    if let Some(value) = enabled {
        fs::write(tray.dir.join("tray.enabled"), if value { "1" } else { "0" }).map_err(|_| ())?;
        tray.enabled.store(value, SeqCst);
    }
    match action.as_deref() {
        Some("hide") => {
            if tray.keep() && hide(&window).is_ok() {
                let _ = fs::write(tray.dir.join("tray.explained"), []);
            } else {
                quit(window.app_handle());
            }
        }
        Some("quit") if tray.pending.swap(0, SeqCst) > 0 => quit(window.app_handle()),
        Some("cancel") => tray.pending.store(0, SeqCst),
        _ => (),
    }
    Ok(tray.enabled.load(SeqCst))
}

fn enabled(dir: &Path) -> bool {
    fs::read(dir.join("tray.enabled")).as_deref().ok() != Some(b"0")
}

pub fn setup(window: WebviewWindow, instance: Instance) {
    let app = window.app_handle();
    let menu = if watcher() {
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| menu(app)))
            .ok()
            .and_then(Result::ok)
    } else {
        None
    };
    app.manage(Tray {
        ready: AtomicBool::new(false),
        enabled: AtomicBool::new(enabled(&instance.dir)),
        dir: instance.dir.clone(),
        menu,
        pending: AtomicUsize::new(0),
        exiting: AtomicBool::new(false),
    });
    let main = window.clone();
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            let state = main.state::<Tray>();
            if !state.keep() {
                return;
            }
            let result = if state.dir.join("tray.explained").exists() {
                hide(&main)
            } else {
                main.eval("window.dispatchEvent(new Event('braincode-explain'))")
            };
            if result.is_ok() {
                api.prevent_close();
            }
        }
    });
    let wake = instance.dir.join("desktop.open");
    app.manage(instance);
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_millis(600));
            if wake.exists() && fs::remove_file(&wake).is_ok() {
                show(&window);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hiding_requires_a_live_tray_at_close() {
        assert!(keep(true, true, false, || true));
        assert!(!keep(true, true, false, || false));
        assert!(!keep(false, true, false, || panic!()));
        assert!(!keep(true, false, false, || panic!()));
        assert!(!keep(true, true, true, || panic!()));
    }

    #[test]
    fn another_launch_signals_the_lock_holder_without_using_a_port() {
        let dir = std::env::current_dir()
            .unwrap()
            .join("../target")
            .join(format!("tray-test-{}", std::process::id()));
        let owner = Instance::acquire(dir.clone(), false).unwrap().unwrap();
        assert!(enabled(&dir));
        fs::write(dir.join("tray.enabled"), "0").unwrap();
        assert!(!enabled(&dir));
        assert!(Instance::acquire(dir.clone(), false).unwrap().is_none());
        assert!(dir.join("desktop.open").exists());
        drop(owner);
        assert!(Instance::acquire(dir.clone(), false).unwrap().is_some());
        fs::remove_dir_all(dir).unwrap();
    }
}
