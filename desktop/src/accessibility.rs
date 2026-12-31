//! Keeps a broken accessibility bus from stopping the app.
//!
//! A second session that shares XDG_RUNTIME_DIR replaces the bus socket, so the advertised
//! address leads to another bus. GTK then fails to register and WebKitGTK crashes on the
//! missing registry while it loads the page.

use std::{
    io::{BufRead, BufReader, Read, Write},
    os::unix::{fs::MetadataExt, net::UnixStream},
    process::Command,
    time::Duration,
};

/// Call before any thread starts. A working bus keeps screen reader support.
pub fn prepare() {
    if std::env::var_os("NO_AT_BRIDGE").is_some() {
        return;
    }
    let address = match std::env::var("AT_SPI_BUS_ADDRESS") {
        Ok(address) if !address.is_empty() => address,
        _ => {
            let Ok(output) = Command::new("dbus-send")
                .args([
                    "--session",
                    "--print-reply=literal",
                    "--reply-timeout=2000",
                    "--dest=org.a11y.Bus",
                    "/org/a11y/bus",
                    "org.a11y.Bus.GetAddress",
                ])
                .output()
            else {
                return;
            };
            String::from_utf8_lossy(&output.stdout).trim().to_owned()
        }
    };
    if !reachable(&address) {
        eprintln!("The accessibility bus does not answer. Continuing without it.");
        // SAFETY: main calls this before it starts any thread.
        unsafe { std::env::set_var("NO_AT_BRIDGE", "1") };
    }
}

/// Whether the bus at this address is the one that advertised it.
fn reachable(address: &str) -> bool {
    let field = |name: &str| {
        address
            .split([':', ','])
            .find_map(|part| part.strip_prefix(name)?.strip_prefix('='))
    };
    let Some(path) = field("path") else {
        // Other transports cannot be replaced through the shared folder.
        return !address.is_empty();
    };
    let identity = || -> std::io::Result<String> {
        let mut stream = UnixStream::connect(path)?;
        stream.set_read_timeout(Some(Duration::from_secs(1)))?;
        let user: String = std::fs::metadata("/proc/self")?
            .uid()
            .to_string()
            .bytes()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        stream.write_all(format!("\0AUTH EXTERNAL {user}\r\n").as_bytes())?;
        let mut reply = String::new();
        BufReader::new(stream.take(128)).read_line(&mut reply)?;
        Ok(reply.trim().to_owned())
    };
    identity().is_ok_and(|reply| {
        reply
            .strip_prefix("OK ")
            .is_some_and(|found| field("guid").is_none_or(|guid| guid == found))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::net::UnixListener;

    #[test]
    fn a_replaced_or_missing_bus_is_not_reachable() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bus");
        let listener = UnixListener::bind(&path).unwrap();
        let server = std::thread::spawn(move || {
            for stream in listener.incoming().take(3) {
                let mut stream = stream.unwrap();
                let _ = stream.read(&mut [0; 64]).unwrap();
                stream.write_all(b"OK abc123\r\n").unwrap();
            }
        });
        let path = path.display();
        assert!(reachable(&format!("unix:path={path},guid=abc123")));
        assert!(!reachable(&format!("unix:path={path},guid=def456")));
        assert!(reachable(&format!("unix:path={path}")));
        server.join().unwrap();
        assert!(!reachable(&format!("unix:path={path},guid=abc123")));
        assert!(!reachable(""));
    }
}
