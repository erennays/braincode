//! Moves an entry without replacing one created by a concurrent writer.
//! A failed move leaves the source intact, including across filesystem boundaries.
use std::{fs, io, path::Path, time::UNIX_EPOCH};

#[cfg(target_os = "linux")]
pub fn exclusive(from: &Path, to: &Path) -> io::Result<()> {
    use std::{
        ffi::{CString, c_char, c_int, c_uint},
        os::unix::ffi::OsStrExt,
    };
    unsafe extern "C" {
        fn renameat2(
            oldfd: c_int,
            old: *const c_char,
            newfd: c_int,
            new: *const c_char,
            flags: c_uint,
        ) -> c_int;
    }
    const AT_FDCWD: c_int = -100;
    const RENAME_NOREPLACE: c_uint = 1;
    let old = CString::new(from.as_os_str().as_bytes())?;
    let new = CString::new(to.as_os_str().as_bytes())?;
    // Both NUL-terminated paths remain live for the synchronous call.
    if unsafe {
        renameat2(
            AT_FDCWD,
            old.as_ptr(),
            AT_FDCWD,
            new.as_ptr(),
            RENAME_NOREPLACE,
        )
    } == 0
    {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(windows)]
pub fn exclusive(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn MoveFileExW(old: *const u16, new: *const u16, flags: u32) -> i32;
    }
    let wide = |path: &Path| -> io::Result<Vec<u16>> {
        let mut value: Vec<_> = path.as_os_str().encode_wide().collect();
        if value.contains(&0) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        value.push(0);
        Ok(value)
    };
    let old = wide(from)?;
    let new = wide(to)?;
    // Keep both buffers alive and opt out of replacement and copy/delete.
    if unsafe { MoveFileExW(old.as_ptr(), new.as_ptr(), 0) } != 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(target_os = "macos")]
pub fn exclusive(from: &Path, to: &Path) -> io::Result<()> {
    use std::{
        ffi::{CString, c_char, c_int, c_uint},
        os::unix::ffi::OsStrExt,
    };
    unsafe extern "C" {
        fn renamex_np(old: *const c_char, new: *const c_char, flags: c_uint) -> c_int;
    }
    const RENAME_EXCL: c_uint = 4;
    let old = CString::new(from.as_os_str().as_bytes())?;
    let new = CString::new(to.as_os_str().as_bytes())?;
    // Both NUL-terminated paths remain live for the synchronous call.
    if unsafe { renamex_np(old.as_ptr(), new.as_ptr(), RENAME_EXCL) } == 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
pub fn exclusive(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

/// Also moves between disks. `copied` runs once the new entry is complete and before the original
/// goes away, because a copy has a new identity.
pub fn transfer(from: &Path, to: &Path, copied: impl FnOnce() -> io::Result<()>) -> io::Result<()> {
    match exclusive(from, to) {
        Err(e) if e.kind() == io::ErrorKind::CrossesDevices => across(from, to, copied),
        result => result,
    }
}

fn across(from: &Path, to: &Path, copied: impl FnOnce() -> io::Result<()>) -> io::Result<()> {
    if fs::symlink_metadata(to).is_ok() {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    let mut key = [0u8; 8];
    getrandom::fill(&mut key).map_err(|_| io::ErrorKind::Other)?;
    let staged = to.with_file_name(format!(".braincode-{:016x}", u64::from_ne_bytes(key)));
    let before = contents(from)?;
    let result = copy(from, &staged).and_then(|()| {
        // A writer that is still active would lose what it adds after the copy.
        if contents(from)? != before {
            return Err(io::ErrorKind::ResourceBusy.into());
        }
        exclusive(&staged, to)
    });
    if let Err(error) = result {
        let _ = remove(&staged);
        return Err(error);
    }
    if let Err(error) = copied() {
        let _ = remove(to);
        return Err(error);
    }
    // The new entry is complete and recorded, so a leftover original is only a duplicate.
    if contents(from).is_ok_and(|now| now == before) {
        let _ = remove(from);
    }
    Ok(())
}

fn remove(path: &Path) -> io::Result<()> {
    if fs::symlink_metadata(path)?.is_dir() {
        fs::remove_dir_all(path)
    } else {
        fs::remove_file(path)
    }
}

fn contents(path: &Path) -> io::Result<Vec<(std::path::PathBuf, u64, Option<u128>)>> {
    let meta = fs::symlink_metadata(path)?;
    let time = meta.modified().ok();
    let time = time.and_then(|t| Some(t.duration_since(UNIX_EPOCH).ok()?.as_nanos()));
    let mut all = vec![(path.to_owned(), meta.len(), time)];
    if meta.is_dir() {
        let mut items = fs::read_dir(path)?.collect::<io::Result<Vec<_>>>()?;
        items.sort_by_key(|item| item.file_name());
        for item in items {
            all.extend(contents(&item.path())?);
        }
    }
    Ok(all)
}

fn copy(from: &Path, to: &Path) -> io::Result<()> {
    let kind = fs::symlink_metadata(from)?;
    if kind.is_dir() {
        fs::create_dir(to)?;
        for item in fs::read_dir(from)? {
            let item = item?;
            copy(&item.path(), &to.join(item.file_name()))?;
        }
        return Ok(());
    }
    #[cfg(unix)]
    if kind.is_symlink() {
        return std::os::unix::fs::symlink(fs::read_link(from)?, to);
    }
    // Reading a pipe or socket would block.
    if !kind.is_file() {
        return Err(io::ErrorKind::Unsupported.into());
    }
    fs::copy(from, to).map(|_| ())
}

/// Tells an entry from a later one at the same path. It survives a rename and a restart, so it
/// leaves out the Unix device number, which some filesystems assign on each mount.
pub fn identity(path: &Path) -> io::Result<String> {
    let created = fs::symlink_metadata(path)?.created().ok();
    let created = created.and_then(|t| Some(t.duration_since(UNIX_EPOCH).ok()?.as_nanos()));
    Ok(format!("{}:{}", number(path)?, created.unwrap_or_default()))
}

#[cfg(unix)]
fn number(path: &Path) -> io::Result<u64> {
    use std::os::unix::fs::MetadataExt;
    Ok(fs::symlink_metadata(path)?.ino())
}

// Windows gives a new file the creation time of one recently removed from the same path.
#[cfg(windows)]
fn number(path: &Path) -> io::Result<u64> {
    use std::{
        ffi::c_void,
        os::windows::{fs::OpenOptionsExt, io::AsRawHandle},
    };
    #[repr(C)]
    #[derive(Default)]
    struct Information {
        attributes: u32,
        times: [u32; 6],
        volume: u32,
        size: [u32; 2],
        links: u32,
        index: [u32; 2],
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetFileInformationByHandle(file: *mut c_void, information: *mut Information) -> i32;
    }
    const SHARE_ALL: u32 = 7;
    const BACKUP_SEMANTICS: u32 = 0x0200_0000;
    const OPEN_REPARSE_POINT: u32 = 0x0020_0000;
    let file = fs::OpenOptions::new()
        .access_mode(0)
        .share_mode(SHARE_ALL)
        .custom_flags(BACKUP_SEMANTICS | OPEN_REPARSE_POINT)
        .open(path)?;
    let mut found = Information::default();
    // The handle and the output buffer remain live for the synchronous call.
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut found) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(u64::from(found.index[0]) << 32 | u64::from(found.index[1]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_copy_between_disks_keeps_the_original_until_the_new_entry_is_recorded() {
        let base = std::env::current_dir()
            .unwrap()
            .join("target")
            .join(format!("relocate-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("from/deep")).unwrap();
        fs::write(base.join("from/deep/a"), "x").unwrap();
        let (from, to) = (base.join("from"), base.join("to"));
        let old = identity(&from).unwrap();

        assert!(across(&from, &to, || Err(io::ErrorKind::Other.into())).is_err());
        assert!(from.join("deep/a").exists() && !to.exists());

        fs::write(&to, "keep").unwrap();
        let error = across(&from, &to, || Ok(())).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read_to_string(&to).unwrap(), "keep");

        let to = base.join("other");
        across(&from, &to, || {
            assert!(from.exists());
            assert_ne!(identity(&to)?, old);
            Ok(())
        })
        .unwrap();
        assert!(!from.exists());
        assert_eq!(fs::read_to_string(to.join("deep/a")).unwrap(), "x");
        let names = fs::read_dir(&base).unwrap().count();
        assert_eq!(names, 2, "no staged copy remains");
        fs::remove_dir_all(base).unwrap();
    }
}
