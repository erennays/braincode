use super::{Value, folders};
use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::PathBuf,
};

pub struct Private {
    pub path: PathBuf,
    lease: File,
}
impl Drop for Private {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}
impl Private {
    pub fn create(config: &Value) -> Option<Self> {
        let dir = folders::data_dir().ok()?;
        let path = dir.join(format!("mcp-{:016x}.json", getrandom::u64().ok()?));
        let mut options = OpenOptions::new();
        options.create_new(true).write(true).read(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let file = options.open(&path).ok()?;
        let mut private = Self { path, lease: file };
        private
            .lease
            .write_all(config.to_string().as_bytes())
            .ok()?;
        private.lease.try_lock_shared().ok()?;
        Some(private)
    }
}

pub(crate) fn cleanup() {
    let Ok(dir) =
        folders::data_dir().and_then(|d| fs::read_dir(d).map_err(|_| super::Error::Storage))
    else {
        return;
    };
    for entry in dir.flatten() {
        let name = entry.file_name();
        if name
            .to_str()
            .and_then(|n| n.strip_prefix("mcp-")?.strip_suffix(".json"))
            .is_some_and(|s| s.len() == 16 && s.bytes().all(|c| c.is_ascii_hexdigit()))
            && entry.file_type().is_ok_and(|t| t.is_file())
            && let Ok(file) = File::open(entry.path())
            && file.try_lock().is_ok()
        {
            let _ = fs::remove_file(entry.path());
        }
    }
}
