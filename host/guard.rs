//! Keeps code and downloads out of the connected Brain folder while its conversations stay there.
use crate::{
    folders, git, transport,
    workspace::{Error, Result},
};
use rusqlite::{Connection, params};
use serde::Serialize;
use std::{
    collections::HashSet,
    env, fs, io,
    path::{Component, Path, PathBuf},
};

const ENTRY_LIMIT: usize = 200_000;
/// Folders the notes app, the memory program and agent CLIs maintain themselves.
const SUPPORT: &[&str] = &[
    ".obsidian",
    ".claude",
    ".agents",
    ".kiro",
    ".codex",
    ".opencode",
    ".omp",
    ".pi",
    ".githooks",
    ".git",
    ".trash",
];
const SUPPORT_FILES: &[&str] = &[".gitignore", ".gitattributes", "beyin.py"];
/// A new folder holding one of these is code, even if it also contains Markdown.
const CODE: &[&str] = &[
    ".git",
    "package.json",
    "node_modules",
    "Cargo.toml",
    "pyproject.toml",
    "requirements.txt",
    "pyvenv.cfg",
    "go.mod",
    "Makefile",
    "CMakeLists.txt",
];

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Place {
    Outside,
    Note,
    /// Allowed, but always shown to the user first.
    Support,
    Foreign,
}

#[derive(Clone)]
pub struct Guard {
    vault: PathBuf,
    folder: PathBuf,
    projects: Option<String>,
}

fn place(rest: &Path) -> Place {
    let names: Vec<_> = rest
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
        .collect();
    let (Some(first), Some(name)) = (names.first(), names.last()) else {
        return Place::Support;
    };
    if SUPPORT.contains(&first.as_str())
        || names.len() == 1 && SUPPORT_FILES.contains(&name.as_str())
        || name.starts_with(".beyin-")
        || first.starts_with(".beyin-")
        || name.ends_with(".swp")
    {
        return Place::Support;
    }
    let hidden = names
        .iter()
        .any(|n| n.starts_with('.') || n == "node_modules");
    if !hidden
        && [".md", ".canvas", ".base"]
            .iter()
            .any(|e| name.ends_with(e))
    {
        Place::Note
    } else {
        Place::Foreign
    }
}

/// Resolves links in the parts that exist. A dangling link has no known target.
fn real(base: &Path, path: &str) -> Option<PathBuf> {
    let path = match path.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with(['/', '\\']) => {
            env::home_dir()?.join(rest.trim_start_matches(['/', '\\']))
        }
        _ => base.join(path),
    };
    let mut target = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                target.pop();
            }
            Component::Normal(name) => {
                target.push(name);
                match fs::canonicalize(&target) {
                    Ok(found) => target = found,
                    Err(_) if fs::symlink_metadata(&target).is_ok() => return None,
                    Err(_) => {}
                }
            }
            root => target.push(root),
        }
    }
    Some(target)
}

/// Splits a shell line into simple commands. Redirect operators become a separate ">" word.
/// This is a check for common mistakes, not a sandbox. The sweep handles what it misses.
fn commands(text: &str) -> Vec<Vec<String>> {
    let mut body = String::new();
    let mut until: Option<String> = None;
    for line in text.lines() {
        if let Some(tag) = &until {
            if line.trim() == tag {
                until = None;
            }
            continue;
        }
        body.push_str(line);
        body.push('\n');
        if let Some((_, rest)) = line.split_once("<<")
            && !rest.starts_with('<')
        {
            let tag: String = rest
                .trim_start_matches(['-', ' ', '\'', '"'])
                .chars()
                .take_while(|c| c.is_alphanumeric() || *c == '_')
                .collect();
            until = (!tag.is_empty()).then_some(tag);
        }
    }
    let mut all = Vec::new();
    let mut words: Vec<String> = Vec::new();
    let mut word: Option<String> = None;
    let mut quote = None;
    let mut chars = body.chars().peekable();
    while let Some(c) = chars.next() {
        if let Some(q) = quote {
            if c == q {
                quote = None;
            } else if c == '\\' && q == '"' && matches!(chars.peek(), Some('"' | '\\' | '$')) {
                word.get_or_insert_default().extend(chars.next());
            } else {
                word.get_or_insert_default().push(c);
            }
            continue;
        }
        match c {
            '\'' | '"' => {
                quote = Some(c);
                word.get_or_insert_default();
            }
            '\\' if !cfg!(windows) => word.get_or_insert_default().extend(chars.next()),
            '>' => {
                if let Some(done) = word.take()
                    && !matches!(done.as_str(), "1" | "2")
                {
                    words.push(done);
                }
                while chars.next_if(|c| matches!(c, '>' | '|')).is_some() {}
                if chars.next_if_eq(&'&').is_some() {
                    while chars.next_if(|c| c.is_ascii_digit() || *c == '-').is_some() {}
                } else {
                    words.push(">".into());
                }
            }
            '&' if chars.peek() == Some(&'>') => words.extend(word.take()),
            ';' | '&' | '|' | '\n' | '(' | ')' | '`' => {
                words.extend(word.take());
                if !words.is_empty() {
                    all.push(std::mem::take(&mut words));
                }
            }
            c if c.is_whitespace() => words.extend(word.take()),
            c => word.get_or_insert_default().push(c),
        }
    }
    words.extend(word);
    if !words.is_empty() {
        all.push(words);
    }
    all
}

fn after<'a>(args: &[&'a str], flags: &[&str]) -> Option<&'a str> {
    let i = args.iter().position(|a| flags.contains(a))?;
    args.get(i + 1).copied()
}

/// Whether a program creates code or downloads in its folder.
fn produces(program: &str, args: &[&str]) -> bool {
    let plain: Vec<_> = args
        .iter()
        .copied()
        .filter(|a| !a.starts_with('-'))
        .collect();
    let first = plain.first().copied().unwrap_or_default();
    let has = |names: &[&str]| args.iter().any(|a| names.contains(a));
    let short = |letters: &[char]| {
        args.iter()
            .any(|a| a.starts_with('-') && !a.starts_with("--") && a.contains(letters))
    };
    match program {
        "npm" | "pnpm" | "yarn" | "bun" => {
            matches!(
                first,
                "install" | "i" | "add" | "ci" | "create" | "init" | "dlx" | "x"
            ) || program == "yarn" && args.is_empty()
        }
        "npx" | "bunx" => {
            first.starts_with("create-") || matches!(first, "degit" | "giget" | "tiged")
        }
        "pip" | "pip3" => first == "install" && has(&["-t", "--target", "-e", "--editable"]),
        "uv" => matches!(first, "init" | "add" | "venv" | "sync"),
        "poetry" | "dotnet" => matches!(first, "new" | "init" | "install" | "build"),
        "python" | "python3" | "py" => after(args, &["-m"]) == Some("venv"),
        "virtualenv" | "yt-dlp" | "youtube-dl" | "aria2c" | "cmake" | "make" | "gcc" | "g++"
        | "cc" | "clang" | "clang++" | "rustc" => true,
        "cargo" => matches!(first, "new" | "init" | "add" | "build" | "run" | "test"),
        "go" => matches!(first, "mod" | "get" | "build"),
        "git" => {
            matches!(first, "clone" | "init")
                || first == "submodule" && plain.get(1) == Some(&"add")
        }
        "gh" => plain.starts_with(&["repo", "clone"]),
        "wget" => true,
        "curl" => has(&["--remote-name", "--output"]) || short(&['O', 'o']),
        "unzip" | "unrar" => !short(&['l', 'p', 't']),
        "7z" => matches!(first, "x" | "e"),
        "tar" => has(&["--extract"]) || args.first().is_some_and(|a| a.contains('x')),
        _ => false,
    }
}

impl Guard {
    /// None when the folder has nothing to do with the vault. A folder that contains the vault is
    /// refused, because the agent could change every note without a check.
    pub fn find(db: &Connection, folder: &Path) -> Result<Option<Self>> {
        let (vault, projects): (Option<String>, Option<String>) =
            db.query_row("SELECT brain,project_root FROM settings", [], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })?;
        let Some(vault) = vault else {
            return Ok(None);
        };
        let root = folders::resolve(&vault).unwrap_or_else(|_| vault.into());
        if folder.starts_with(&root) {
            return Ok(Some(Self {
                projects: projects.filter(|p| !Path::new(p).starts_with(&root)),
                vault: root,
                folder: folder.into(),
            }));
        }
        if root.starts_with(folder) {
            return Err(Error::Forbidden);
        }
        Ok(None)
    }

    pub fn place(&self, path: &str) -> Option<Place> {
        let target = real(&self.folder, path)?;
        Some(
            target
                .strip_prefix(&self.vault)
                .map_or(Place::Outside, place),
        )
    }

    /// Some(true) passes in edit mode, Some(false) is refused and None goes to the user.
    pub fn edit<'a>(&self, paths: impl IntoIterator<Item = &'a str>) -> Option<bool> {
        let places: Vec<_> = paths.into_iter().map(|p| self.place(p)).collect();
        if places.contains(&Some(Place::Foreign)) {
            Some(false)
        } else if !places.is_empty() && places.iter().all(|p| *p == Some(Place::Note)) {
            Some(true)
        } else {
            None
        }
    }

    pub fn refuses(&self, command: &str, cwd: Option<&str>) -> bool {
        let start = cwd.map_or_else(|| Some(self.folder.clone()), |c| real(&self.folder, c));
        self.scan(command, start, 0)
    }

    fn scan(&self, text: &str, mut cwd: Option<PathBuf>, depth: u8) -> bool {
        for words in commands(text) {
            let mut words: Vec<&str> = words.iter().map(String::as_str).collect();
            let mut targets = Vec::new();
            while let Some(i) = words.iter().position(|w| *w == ">") {
                words.remove(i);
                if i < words.len() {
                    targets.push(words.remove(i));
                }
            }
            let skip = words
                .iter()
                .take_while(|w| {
                    matches!(
                        **w,
                        "sudo" | "env" | "command" | "exec" | "time" | "nohup" | "then" | "do"
                    ) || w.split_once('=').is_some_and(|(name, _)| {
                        !name.is_empty() && name.chars().all(|c| c.is_alphanumeric() || c == '_')
                    })
                })
                .count();
            let words = &words[skip..];
            let resolve = |cwd: &Option<PathBuf>, path: &str| {
                (!path.contains(['$', '`', '*']))
                    .then(|| real(cwd.as_ref()?, path))
                    .flatten()
            };
            let foreign = |path: &Path| {
                path.strip_prefix(&self.vault)
                    .is_ok_and(|rest| !path.is_dir() && place(rest) == Place::Foreign)
            };
            let (program, args) = match words.split_first() {
                Some((first, rest)) => (first.rsplit(['/', '\\']).next().unwrap_or(first), rest),
                None => ("", words),
            };
            let program = program.strip_suffix(".exe").unwrap_or(program);
            if matches!(program, "cd" | "pushd") {
                cwd = resolve(&cwd, args.first().copied().unwrap_or("~"));
                continue;
            }
            if matches!(program, "bash" | "sh" | "zsh" | "dash")
                && let Some(i) = args
                    .iter()
                    .position(|a| a.starts_with('-') && !a.starts_with("--") && a.ends_with('c'))
                && let Some(script) = args.get(i + 1)
                && (depth == 4 || self.scan(script, cwd.clone(), depth + 1))
            {
                return true;
            }
            let plain: Vec<_> = args
                .iter()
                .copied()
                .filter(|a| !a.starts_with('-'))
                .collect();
            match program {
                "tee" | "touch" => targets.extend(&plain),
                "cp" | "mv" | "ln" | "rsync" | "install" => {
                    if let [sources @ .., last] = plain.as_slice() {
                        match resolve(&cwd, last) {
                            Some(dir) if dir.is_dir() => {
                                if sources.iter().any(|s| {
                                    Path::new(s)
                                        .file_name()
                                        .is_some_and(|name| foreign(&dir.join(name)))
                                }) {
                                    return true;
                                }
                            }
                            _ => targets.push(last),
                        }
                    }
                }
                _ => {}
            }
            if targets
                .iter()
                .any(|t| resolve(&cwd, t).is_some_and(|p| foreign(&p)))
            {
                return true;
            }
            if !produces(program, args) {
                continue;
            }
            let elsewhere = match program {
                "git" if plain.contains(&"clone") => {
                    let i = plain.iter().position(|a| *a == "clone").unwrap_or(0);
                    plain.get(i + 2).copied().or(after(args, &["-C"]))
                }
                "git" if plain.first() == Some(&"init") => plain.get(1).copied(),
                "gh" => plain.get(3).copied(),
                "curl" => args
                    .iter()
                    .position(|a| {
                        *a == "--output"
                            || !a.starts_with("--") && a.starts_with('-') && a.ends_with('o')
                    })
                    .and_then(|i| args.get(i + 1).copied()),
                "wget" => after(args, &["-O", "-P"]),
                "git" | "make" | "tar" | "npm" | "pnpm" => after(args, &["-C", "--prefix"]),
                "unzip" => after(args, &["-d"]),
                _ => None,
            };
            let here = match elsewhere {
                Some("-" | "/dev/null") => continue,
                Some(path) => resolve(&cwd, path),
                None => cwd.clone(),
            };
            if here.is_some_and(|p| p.starts_with(&self.vault)) {
                return true;
            }
        }
        false
    }

    /// Goes with each request, since not every CLI passes a refusal reason on to its model.
    pub fn notice(&self) -> String {
        let place = match &self.projects {
            Some(root) => format!("a project folder under {root}"),
            None => "a separate project folder. Ask the user which one".into(),
        };
        format!(
            "BrainCode note: this conversation works in the user's notes folder. Only write notes here (.md, .canvas, .base). Put code, downloads, installs and other files in {place}. BrainCode refuses or moves anything else."
        )
    }

    fn walk(&self, dir: &Path, visit: &mut impl FnMut(&Path, &Path, bool) -> bool) -> bool {
        let Ok(children) = fs::read_dir(dir) else {
            return true;
        };
        for item in children.flatten() {
            let path = item.path();
            let Ok(rest) = path.strip_prefix(&self.vault) else {
                continue;
            };
            let Ok(kind) = item.file_type() else { continue };
            // Links are never followed.
            if place(rest) == Place::Support {
                continue;
            }
            if visit(&path, rest, kind.is_dir()) && kind.is_dir() && !self.walk(&path, visit) {
                return false;
            }
        }
        true
    }

    pub fn snapshot(&self) -> transport::Result<HashSet<PathBuf>> {
        let mut known = HashSet::new();
        self.walk(&self.vault, &mut |_, rest, _| {
            known.len() < ENTRY_LIMIT && known.insert(rest.to_owned())
        });
        if known.len() >= ENTRY_LIMIT {
            return Err("brainLarge");
        }
        Ok(known)
    }

    /// Moves entries that appeared since the snapshot and are not notes to a holding folder.
    /// Existing files stay where they are, even if the run changed them.
    pub fn sweep(
        &self,
        db: &Connection,
        data: &Path,
        reply: i64,
        known: &HashSet<PathBuf>,
    ) -> Vec<(String, Option<String>)> {
        let mut found = Vec::new();
        self.walk(&self.vault, &mut |path, rest, directory| {
            if known.contains(rest) {
                return directory;
            }
            let link = fs::symlink_metadata(path).is_ok_and(|m| m.is_symlink());
            let code = directory
                && (rest
                    .file_name()
                    .is_some_and(|n| n == "node_modules" || n == ".venv")
                    || CODE
                        .iter()
                        .any(|n| fs::symlink_metadata(path.join(n)).is_ok()));
            if code || link || !directory && place(rest) != Place::Note {
                found.push((path.to_owned(), rest.to_owned()));
                return false;
            }
            directory
        });
        // A pull brings in files the user already keeps with the notes on another computer.
        if !found.is_empty()
            && let Ok(list) = git::run(
                &self.vault,
                &["ls-tree", "-r", "--name-only", "-z", "@{upstream}"],
            )
        {
            let kept: Vec<_> = list.split_terminator('\0').map(Path::new).collect();
            found.retain(|(_, rest)| !kept.iter().any(|path| path.starts_with(rest)));
        }
        if found.is_empty() {
            return Vec::new();
        }
        let holding = folders::create(&data.join("moved"), &reply.to_string());
        found
            .into_iter()
            .map(|(path, rest)| {
                let shown = rest.to_string_lossy().replace('\\', "/");
                let moved = holding.as_ref().ok().and_then(|root| {
                    let target = Path::new(root).join(&rest);
                    let printed = folders::printable(&target).ok()?;
                    let vault = folders::printable(&self.vault).ok()?;
                    // Recorded first, so a crash cannot lose track of a moved file.
                    db.execute(
                        "INSERT INTO moves(vault,path,target) VALUES(?,?,?)",
                        params![vault, shown, printed],
                    )
                    .ok()?;
                    let id = db.last_insert_rowid();
                    if relocate(&path, &target).is_err() {
                        let _ = db.execute("DELETE FROM moves WHERE id=?", [id]);
                        return None;
                    }
                    Some(printed)
                });
                (shown, moved)
            })
            .collect()
    }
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
    if kind.is_symlink() {
        #[cfg(unix)]
        return std::os::unix::fs::symlink(fs::read_link(from)?, to);
        #[cfg(not(unix))]
        return Err(io::ErrorKind::Unsupported.into());
    }
    fs::copy(from, to).map(|_| ())
}

/// Never replaces an existing entry. Falls back to a copy when the folders are on different disks.
fn relocate(from: &Path, to: &Path) -> io::Result<()> {
    if fs::symlink_metadata(to).is_ok() {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    let Err(error) = fs::rename(from, to) else {
        return Ok(());
    };
    if error.kind() != io::ErrorKind::CrossesDevices {
        return Err(error);
    }
    let directory = fs::symlink_metadata(from)?.is_dir();
    if let Err(error) = copy(from, to) {
        // Only this incomplete copy is removed. The original is still in place.
        let _ = if directory {
            fs::remove_dir_all(to)
        } else {
            fs::remove_file(to)
        };
        return Err(error);
    }
    if directory {
        fs::remove_dir_all(from)
    } else {
        fs::remove_file(from)
    }
}

#[derive(Serialize)]
pub struct Moved {
    id: i64,
    path: String,
    target: String,
}

pub fn moved(db: &Connection, vault: &str) -> Result<Vec<Moved>> {
    let mut query =
        db.prepare("SELECT id,path,target FROM moves WHERE vault=? ORDER BY id DESC LIMIT 200")?;
    let rows = query
        .query_map([vault], |r| {
            Ok(Moved {
                id: r.get(0)?,
                path: r.get(1)?,
                target: r.get(2)?,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    // The user may have taken a file out of the holding folder already.
    Ok(rows
        .into_iter()
        .filter(|row| fs::symlink_metadata(&row.target).is_ok())
        .collect())
}

pub fn restore(db: &Connection, vault: &str, id: i64) -> Result<()> {
    // A run in progress would treat the restored entry as new and move it again.
    if db.query_row(
        "SELECT EXISTS(SELECT 1 FROM agent_replies WHERE status='running' AND updated >= unixepoch()-30)",
        [],
        |r| r.get(0),
    )? {
        return Err(Error::Running);
    }
    let (path, target): (String, String) = db
        .query_row(
            "SELECT path,target FROM moves WHERE id=? AND vault=?",
            params![id, vault],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .map_err(|_| Error::Stale)?;
    let root = folders::resolve(vault)?;
    // A link created since the move must not redirect the entry elsewhere.
    let home = real(&root, &path)
        .filter(|p| p.starts_with(&root))
        .ok_or(Error::Folder)?;
    relocate(Path::new(&target), &home).map_err(|_| Error::Folder)?;
    db.execute("DELETE FROM moves WHERE id=?", [id])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> (PathBuf, Guard) {
        let base = env::current_dir()
            .unwrap()
            .join("target")
            .join(format!("guard-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("vault/Projects")).unwrap();
        fs::create_dir_all(base.join("code")).unwrap();
        let base = fs::canonicalize(base).unwrap();
        let guard = Guard {
            vault: base.join("vault"),
            folder: base.join("vault"),
            projects: None,
        };
        (base, guard)
    }

    #[test]
    fn edits_reach_notes_only() {
        let (base, guard) = fixture("edits");
        assert_eq!(guard.edit(["Projects/çalışma.md", "b.canvas"]), Some(true));
        for path in [
            "app.py",
            "Projects/a.png",
            "Projects/../x.js",
            ".cache/x.md",
            "node_modules/a/README.md",
        ] {
            assert_eq!(guard.edit(["a.md", path]), Some(false), "{path}");
        }
        for path in [".claude/settings.json", "beyin.py", ".git/config"] {
            assert_eq!(guard.edit([path]), None, "{path}");
        }
        assert_eq!(guard.edit(["../code/app.py"]), None);
        assert_eq!(guard.edit([]), None);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn commands_that_create_code_are_refused_only_in_the_vault() {
        let (base, guard) = fixture("commands");
        for text in [
            "npm install react",
            "/bin/bash -lc 'cd Projects && git init'",
            "git clone https://example.invalid/a.git",
            "echo hi > app.py",
            "echo hi>app.py",
            "sudo wget https://example.invalid/a.zip",
            "cp ../code/a.png Projects/",
            "curl -sLo a.zip https://example.invalid",
            "cd ../code; cd ../vault; make",
            "tar xzf a.tgz",
        ] {
            assert!(guard.refuses(text, None), "{text}");
        }
        for text in [
            "cd ../code && npm install && echo hi > app.py",
            "git clone https://example.invalid/a.git ../code/a",
            "git commit -m 'fix; npm install'",
            "cat > note.md <<'EOF'\nnpm install\nEOF",
            "python3 beyin.py context x 2>/dev/null",
            "ls 2>&1 | head",
            "curl -s https://example.invalid",
            "git pull --rebase && git push",
            "mv a.md Projects/",
            "tar xzf a.tgz -C ../code",
        ] {
            assert!(!guard.refuses(text, None), "{text}");
        }
        assert!(!guard.refuses("make", Some("../code")));
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn new_files_move_out_and_return_without_replacing_anything() {
        let (base, guard) = fixture("sweep");
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE TABLE moves(id INTEGER PRIMARY KEY,vault TEXT,path TEXT,target TEXT);
             CREATE TABLE agent_replies(status TEXT,updated INTEGER);",
        )
        .unwrap();
        let write = |path: &str| {
            let file = guard.vault.join(path);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "x").unwrap();
        };
        write("Projects/old.png");
        let known = guard.snapshot().unwrap();
        for path in [
            "Projects/new.md",
            "Projects/new.png",
            "app/package.json",
            "app/README.md",
            "topic/plan.md",
            "topic/run.py",
            ".claude/x.json",
        ] {
            write(path);
        }
        let mut names: Vec<_> = guard
            .sweep(&db, &base, 7, &known)
            .into_iter()
            .map(|(path, target)| {
                assert!(target.is_some());
                path
            })
            .collect();
        names.sort();
        assert_eq!(names, ["Projects/new.png", "app", "topic/run.py"]);
        for path in [
            "Projects/old.png",
            "Projects/new.md",
            "topic/plan.md",
            ".claude/x.json",
        ] {
            assert!(guard.vault.join(path).exists(), "{path}");
        }
        assert!(base.join("moved/7/app/README.md").exists());
        let vault = folders::printable(&guard.vault).unwrap();
        let app = moved(&db, &vault)
            .unwrap()
            .into_iter()
            .find(|m| m.path == "app")
            .unwrap();
        write("app/other.md");
        assert!(restore(&db, &vault, app.id).is_err());
        fs::remove_dir_all(guard.vault.join("app")).unwrap();
        restore(&db, &vault, app.id).unwrap();
        assert!(guard.vault.join("app/package.json").exists());
        assert_eq!(moved(&db, &vault).unwrap().len(), 2);
        fs::remove_dir_all(base).unwrap();
    }
}
