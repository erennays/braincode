use std::time::Duration;
use tauri::utils::{config::BundleType, platform::bundle_type};
use tauri_plugin_updater::UpdaterExt;

pub fn package() -> Option<&'static str> {
    match (std::env::consts::ARCH, bundle_type()) {
        ("x86_64", Some(BundleType::Deb)) => Some("amd64.deb"),
        ("x86_64", Some(BundleType::Nsis)) => Some("x64-setup.exe"),
        _ => None,
    }
}

fn matches_release(version: &str, suffix: &str, url: &str) -> bool {
    let mut parts = version.split('.');
    (0..3).all(|_| parts.next().is_some_and(|p| p.parse::<u64>().is_ok_and(|n| n.to_string() == p)))
        && parts.next().is_none()
        && ["v", ""].iter().any(|prefix| {
            url == format!("https://github.com/erennays/braincode/releases/download/{prefix}{version}/BrainCode_{version}_{suffix}")
        })
}

#[tauri::command]
pub async fn install_update<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    version: String,
) -> Result<(), &'static str> {
    static INSTALL: tauri::async_runtime::Mutex<()> = tauri::async_runtime::Mutex::const_new(());
    let _guard = INSTALL.try_lock().map_err(|_| "busy")?;
    let suffix = package().ok_or("unsupported")?;
    let reservation = braincode::maintenance::reserve()?;
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|_| "check")?;
    let update = updater.check().await.map_err(|_| "check")?.ok_or("check")?;
    if update.version != version || !matches_release(&version, suffix, update.download_url.as_str())
    {
        return Err("check");
    }
    // download verifies both the package signature and the signed version.
    let bytes = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|_| "download")?;
    tauri::async_runtime::spawn_blocking(move || {
        reservation.prepare(&version)?;
        if let Err(error) = install_package(bytes, update) {
            reservation.failed();
            return Err(error);
        }
        // Keep new work paused until this process exits, including after the IPC call returns.
        static INSTALLED: std::sync::OnceLock<braincode::maintenance::Installation> =
            std::sync::OnceLock::new();
        let _ = INSTALLED.set(reservation);
        Ok(())
    })
    .await
    .map_err(|_| "install")??;
    app.exit(0);
    Ok(())
}

fn install_package(
    bytes: Vec<u8>,
    _update: tauri_plugin_updater::Update,
) -> Result<(), &'static str> {
    #[cfg(target_os = "linux")]
    {
        install_deb(&bytes)
    }
    #[cfg(not(target_os = "linux"))]
    _update.install(bytes).map_err(|_| "install")
}

#[cfg(target_os = "linux")]
fn install_deb(bytes: &[u8]) -> Result<(), &'static str> {
    // Use only the system authorization dialog. The plugin also falls back to collecting a sudo password.
    use std::os::unix::fs::PermissionsExt;
    let dir = tempfile::Builder::new()
        .permissions(std::fs::Permissions::from_mode(0o700))
        .tempdir()
        .map_err(|_| "install")?;
    let path = dir.path().join("brain-code.deb");
    std::fs::write(&path, bytes).map_err(|_| "install")?;
    let status = std::process::Command::new("/usr/bin/pkexec")
        .args(["/usr/bin/dpkg", "-i"])
        .arg(path)
        .status()
        .map_err(|_| "install")?;
    status.success().then_some(()).ok_or("install")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn desktop_bridge_reaches_only_the_guarded_command() {
        let app = tauri::test::mock_builder()
            .invoke_handler(tauri::generate_handler![install_update])
            .build(tauri::generate_context!())
            .unwrap();
        let url: tauri::Url = "http://127.0.0.1:4318/".parse().unwrap();
        let view = tauri::WebviewWindowBuilder::new(
            &app,
            "main",
            tauri::WebviewUrl::External(url.clone()),
        )
        .build()
        .unwrap();
        let invoke = |cmd: &str| {
            tauri::test::get_ipc_response(
                &view,
                tauri::webview::InvokeRequest {
                    cmd: cmd.into(),
                    callback: tauri::ipc::CallbackFn(0),
                    error: tauri::ipc::CallbackFn(1),
                    url: url.clone(),
                    body: tauri::ipc::InvokeBody::Json(serde_json::json!({"version":"1.0.0"})),
                    headers: Default::default(),
                    invoke_key: tauri::test::INVOKE_KEY.into(),
                },
            )
            .err()
            .unwrap()
        };
        assert_eq!(invoke("install_update"), "unsupported");
        assert!(
            invoke("plugin:updater|install")
                .as_str()
                .unwrap()
                .contains("not allowed")
        );
    }

    #[test]
    fn only_the_confirmed_stable_package_is_accepted() {
        let url = "https://github.com/erennays/braincode/releases/download/v1.2.3/BrainCode_1.2.3_amd64.deb";
        assert!(matches_release("1.2.3", "amd64.deb", url));
        assert!(matches_release(
            "1.2.3",
            "x64-setup.exe",
            &url.replace("amd64.deb", "x64-setup.exe")
        ));
        assert!(!matches_release("1.2.3", "x64-setup.exe", url));
        assert!(!matches_release("1.2.4", "amd64.deb", url));
        assert!(!matches_release(
            "1.2.3",
            "amd64.deb",
            &url.replace("erennays", "other")
        ));
        assert!(!matches_release(
            "1.2.3-beta",
            "amd64.deb",
            &url.replace("1.2.3", "1.2.3-beta")
        ));
    }
}

#[cfg(test)]
#[test]
#[ignore = "requires local signed release packages and target/latest.json"]
fn verify_release_packages() {
    use std::path::Path;
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../target");
    let manifest: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join("latest.json")).unwrap()).unwrap();
    let mut context = tauri::generate_context!();
    assert_eq!(
        manifest["version"],
        context.package_info().version.to_string()
    );
    context.package_info_mut().version = "0.0.0".parse().unwrap();
    let app = tauri::test::mock_builder()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .build(context)
        .unwrap();
    let targets = manifest["platforms"].as_object().unwrap();
    assert!(!targets.is_empty());
    for target in targets.keys() {
        let (bundle, suffix) = match target.as_str() {
            "linux-x86_64" => ("deb", "amd64.deb"),
            "windows-x86_64" => ("nsis", "x64-setup.exe"),
            _ => panic!("unexpected platform"),
        };
        let updater = app.updater_builder().target(target).build().unwrap();
        let update = updater.restore_update(manifest.clone()).unwrap().unwrap();
        assert!(matches_release(
            &update.version,
            suffix,
            update.download_url.as_str()
        ));
        let name = format!("BrainCode_{}_{suffix}", update.version);
        let mut bytes = std::fs::read(dir.join("release/bundle").join(bundle).join(name)).unwrap();
        update.verify(&bytes).unwrap();
        let mut wrong_version = update.clone();
        wrong_version.version = "999.0.0".into();
        assert!(wrong_version.verify(&bytes).is_err());
        bytes[0] ^= 1;
        assert!(update.verify(&bytes).is_err());
    }
}
