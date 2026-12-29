//! Keeps code and downloads out of the connected Brain folder while its conversations stay there.
use crate::{
    folders, git, transport,
    workspace::{Error, Result},
};
use rusqlite::{Connection, params};
use serde::Serialize;
use std::{
    collections::{HashMap, HashSet},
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
/// Group new code trees only when they contain no notes.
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

/// What earlier passes of one run saw.
#[derive(Default)]
pub struct Watch {
    seen: HashSet<PathBuf>,
    failed: HashMap<PathBuf, u8>,
    holding: Option<PathBuf>,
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

// Keeping a file during cleanup never grants an agent permission to write it.
fn keep_file(rest: &Path) -> bool {
    if place(rest) == Place::Note {
        return true;
    }
    let extension = rest
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default();
    if [
        "png", "jpg", "jpeg", "webp", "gif", "avif", "heic", "heif", "bmp", "tif", "tiff", "pdf",
    ]
    .iter()
    .any(|ext| extension.eq_ignore_ascii_case(ext))
    {
        return true;
    }
    rest.parent() == Some(Path::new("receipts"))
        && rest
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(|s| s.strip_suffix(".json"))
            .and_then(|s| s.rsplit_once(".md.private-"))
            .is_some_and(|(name, index)| {
                !name.is_empty() && !index.is_empty() && index.bytes().all(|b| b.is_ascii_digit())
            })
}

/// Whether nothing below a folder can be a note, so it moves as a whole.
fn sealed(rest: &Path) -> bool {
    let name = rest.file_name().unwrap_or_default().to_string_lossy();
    name.starts_with('.') || name.eq_ignore_ascii_case("node_modules")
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
        "pip" | "pip3" => first == "install",
        "uv" => {
            matches!(first, "init" | "add" | "venv" | "sync")
                || plain.starts_with(&["pip", "install"])
        }
        "poetry" | "dotnet" => matches!(first, "new" | "init" | "install" | "build"),
        "python" | "python3" | "py" => {
            after(args, &["-m"]) == Some("venv")
                || matches!(plain.as_slice(), ["pip" | "pip3", "install", ..])
        }
        "virtualenv" | "yt-dlp" | "youtube-dl" | "aria2c" | "cmake" | "make" | "gcc" | "g++"
        | "cc" | "clang" | "clang++" | "rustc" => true,
        "cargo" => matches!(first, "new" | "init" | "add" | "build" | "run" | "test"),
        "go" => matches!(first, "mod" | "get" | "build"),
        "git" => {
            plain.iter().any(|a| matches!(*a, "clone" | "init"))
                || first == "submodule" && plain.get(1) == Some(&"add")
        }
        "gh" => plain.starts_with(&["repo", "clone"]),
        "wget" => true,
        "curl" => {
            has(&["--remote-name", "--output"])
                || args.iter().any(|a| a.starts_with("--output="))
                || short(&['O', 'o'])
        }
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
        let root = folders::resolve(&vault).unwrap_or_else(|_| PathBuf::from(&vault));
        if folders::printable(&root)? != vault
            && Path::new(&folders::printable(folder)?).starts_with(&vault)
        {
            return Err(Error::Forbidden);
        }
        if folder.starts_with(&root) {
            return Ok(Some(Self {
                projects: projects.filter(|p| !Path::new(p).starts_with(&root)),
                vault: root,
                folder: folder.into(),
            }));
        }
        // A missing vault keeps its saved spelling, which differs from a canonical Windows path.
        if root.starts_with(folder) || Path::new(&vault).starts_with(folders::printable(folder)?) {
            return Err(Error::Forbidden);
        }
        Ok(None)
    }

    pub fn for_project(mut self, db: &Connection, project: i64) -> Result<Self> {
        let data = fs::canonicalize(folders::data_dir()?).map_err(|_| Error::Folder)?;
        if data.starts_with(&self.vault) || self.vault.starts_with(&data) {
            return Err(Error::Forbidden);
        }
        self.projects = linked(db, &folders::printable(&self.vault)?, project)?
            .or(self.projects)
            .filter(|path| destination(path, &self.vault, &data).is_ok());
        Ok(self)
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
            let lower = program.to_ascii_lowercase();
            let program = lower.strip_suffix(".exe").unwrap_or(&lower);
            if matches!(program, "powershell" | "pwsh" | "cmd")
                && let Some(script) = after(args, &["-Command", "-command", "-c", "/c", "/C"])
                && (depth == 4 || self.scan(script, cwd.clone(), depth + 1))
            {
                return true;
            }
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
                "out-file" | "set-content" | "add-content" | "new-item" | "invoke-webrequest"
                | "iwr" => {
                    let download = matches!(program, "invoke-webrequest" | "iwr");
                    if let Some(path) = after(
                        args,
                        &[
                            "-OutFile",
                            "-outfile",
                            "-FilePath",
                            "-filepath",
                            "-Path",
                            "-path",
                            "-LiteralPath",
                            "-literalpath",
                        ],
                    )
                    .or_else(|| plain.first().copied().filter(|_| !download))
                    {
                        targets.push(path);
                    }
                }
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
                "git" if args.first() == Some(&"-C") && args.len() >= 3 => {
                    let at = resolve(&cwd, args[1]);
                    if at.is_none_or(|p| p.starts_with(&self.vault)) {
                        return true;
                    }
                    continue;
                }
                "git" if plain.contains(&"clone") => {
                    let i = plain.iter().position(|a| *a == "clone").unwrap_or(0);
                    plain.get(i + 2).copied().or(after(args, &["-C"]))
                }
                "git" if plain.first() == Some(&"init") => plain.get(1).copied(),
                "gh" => plain.get(3).copied(),
                "pip" | "pip3" | "python" | "python3" | "py" | "uv" => {
                    after(args, &["-t", "--target", "--prefix"])
                }
                "curl" if args.iter().any(|a| a.starts_with("--output=")) => {
                    args.iter().find_map(|a| a.strip_prefix("--output="))
                }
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
            if here.is_none_or(|p| p.starts_with(&self.vault)) {
                return true;
            }
        }
        false
    }

    /// Goes with each request, since not every CLI passes a refusal reason on to its model.
    pub fn notice(&self) -> String {
        let place = match &self.projects {
            Some(root) => format!("the external code folder {root}"),
            None => "a separate project folder. Ask the user which one".into(),
        };
        format!(
            "BrainCode note: this conversation works in the user's notes folder. Only write notes here (.md, .canvas, .base). Put code, downloads, installs and other files in {place}. BrainCode refuses or moves anything else."
        )
    }

    fn walk(
        &self,
        dir: &Path,
        known: Option<&HashSet<PathBuf>>,
        entries: &mut std::collections::BTreeMap<PathBuf, fs::FileType>,
    ) -> transport::Result<()> {
        for item in fs::read_dir(dir).map_err(|_| "brainScan")? {
            let item = item.map_err(|_| "brainScan")?;
            let path = item.path();
            let rest = path.strip_prefix(&self.vault).map_err(|_| "brainScan")?;
            if place(rest) == Place::Support {
                continue;
            }
            if entries.len() >= ENTRY_LIMIT || rest.components().count() > 256 {
                return Err("brainLarge");
            }
            let kind = item.file_type().map_err(|_| "brainScan")?;
            entries.insert(rest.to_owned(), kind);
            let new = known.is_some_and(|known| !known.contains(rest));
            if kind.is_dir() && !kind.is_symlink() && !(new && sealed(rest)) {
                self.walk(&path, known, entries)?;
            }
        }
        Ok(())
    }

    pub fn snapshot(&self) -> transport::Result<HashSet<PathBuf>> {
        let mut entries = std::collections::BTreeMap::new();
        self.walk(&self.vault, None, &mut entries)?;
        Ok(entries.into_keys().collect())
    }

    fn candidates(&self, known: &HashSet<PathBuf>) -> transport::Result<Vec<PathBuf>> {
        let mut entries = std::collections::BTreeMap::new();
        self.walk(&self.vault, Some(known), &mut entries)?;
        let mut keep = HashSet::new();
        let mut code = HashSet::new();
        let mut candidates = Vec::new();
        // Visit children before their parents so even deeply nested notes keep their folders.
        for (rest, kind) in entries.iter().rev() {
            let parent = rest.parent().unwrap_or(Path::new(""));
            let name = rest
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or_default();
            if CODE.contains(&name) {
                code.insert(parent);
            }
            if known.contains(rest)
                || keep.contains(rest.as_path())
                || kind.is_file() && keep_file(rest)
            {
                keep.insert(parent);
            } else if !kind.is_dir()
                || kind.is_symlink()
                || code.contains(rest.as_path())
                || sealed(rest)
            {
                candidates.push(rest);
            }
        }
        if candidates.is_empty() {
            return Ok(vec![]);
        }
        let mut tracked = HashSet::new();
        if self.vault.join(".git").exists() {
            match git::run(
                &self.vault,
                &["ls-tree", "-r", "--name-only", "-z", "@{upstream}"],
            ) {
                Ok(list) => {
                    for file in list.split_terminator('\0') {
                        tracked.extend(Path::new(file).ancestors().map(Path::to_owned));
                    }
                }
                Err(Error::Git) => {}
                Err(_) => return Err("brainScan"),
            }
        }
        let mut found: Vec<PathBuf> = Vec::new();
        for rest in candidates.into_iter().rev() {
            if !tracked.contains(rest) && !found.last().is_some_and(|p| rest.starts_with(p)) {
                found.push(rest.clone());
            }
        }
        Ok(found)
    }

    /// Moves new disallowed entries to a holding folder.
    /// Existing files stay where they are, even if the run changed them.
    pub fn sweep(
        &self,
        db: &Connection,
        data: &Path,
        reply: i64,
        known: &HashSet<PathBuf>,
        watch: &mut Watch,
        last: bool,
    ) -> Vec<(String, Option<String>)> {
        let Ok(mut found) = self.candidates(known) else {
            return if last {
                vec![(".".into(), None)]
            } else {
                vec![]
            };
        };
        if !last {
            // An editor saves a note through a short-lived file beside it. Wait for a second look.
            let seen = std::mem::replace(&mut watch.seen, found.iter().cloned().collect());
            // A scanner or indexer can lock a new file briefly. Leave lasting failures to the final pass.
            found.retain(|rest| {
                seen.contains(rest) && watch.failed.get(rest).is_none_or(|tries| *tries < 3)
            });
        }
        found
            .into_iter()
            .map(|rest| {
                let shown = rest
                    .iter()
                    .map(|n| n.to_string_lossy())
                    .collect::<Vec<_>>()
                    .join("/");
                let mut hold = |root: &Path| self.hold(db, root, reply, &rest, &shown, last).ok();
                let mut moved = watch.holding.as_deref().and_then(&mut hold);
                // The same name can appear again during a run.
                if moved.is_none()
                    && let Ok(root) = holding(data, &self.vault, reply)
                {
                    moved = hold(&root);
                    watch.holding = Some(root);
                }
                if moved.is_none() {
                    *watch.failed.entry(rest).or_default() += 1;
                }
                (shown, moved)
            })
            .collect()
    }

    fn hold(
        &self,
        db: &Connection,
        root: &Path,
        reply: i64,
        rest: &Path,
        shown: &str,
        last: bool,
    ) -> Result<String> {
        if rest.to_str().is_none() || relative(shown)? != rest {
            return Err(Error::Folder);
        }
        let source = entry(&self.vault, rest, false)?;
        let target = entry(root, rest, true)?;
        if fs::symlink_metadata(&target).is_ok() {
            return Err(Error::Duplicate);
        }
        let printed = folders::printable(&target)?;
        let vault = folders::printable(&self.vault)?;
        let key = identity(&source)?;
        // Recorded first, so a crash cannot lose track of a moved entry.
        let tx = db.unchecked_transaction()?;
        tx.execute(
            "INSERT INTO moves(vault,path,target) VALUES(?,?,?)",
            params![vault, shown, printed],
        )?;
        let id = tx.last_insert_rowid();
        let owned = tx.execute(
            "INSERT INTO move_info(entry,identity,project,chat,reply)
            SELECT ?,?,c.project,c.id,m.id FROM messages m JOIN chats c ON c.id=m.chat WHERE m.id=?",
            params![id, key, reply],
        )?;
        if owned != 1 {
            return Err(Error::Stale);
        }
        tx.commit()?;
        // Another disk needs a copy, which is only safe once the agent has stopped writing.
        let result = if last {
            crate::relocate::transfer(&source, &target, || renew(db, id, &target))
        } else {
            crate::relocate::exclusive(&source, &target)
        };
        if result.is_err() {
            db.execute("DELETE FROM move_info WHERE entry=?", [id])?;
            db.execute("DELETE FROM moves WHERE id=?", [id])?;
            return Err(Error::Folder);
        }
        Ok(printed)
    }
}

// A path can be reused after a move. Only recover the entry that was recorded.
fn identity(path: &Path) -> Result<String> {
    crate::relocate::identity(path).map_err(|_| Error::Stale)
}

fn renew(db: &Connection, id: i64, path: &Path) -> io::Result<()> {
    let key = crate::relocate::identity(path)?;
    db.execute(
        "UPDATE move_info SET identity=? WHERE entry=?",
        params![key, id],
    )
    .map(|_| ())
    .map_err(io::Error::other)
}

fn relative(path: &str) -> Result<PathBuf> {
    if !path.split('/').all(|part| {
        !part.is_empty()
            && !matches!(part, "." | "..")
            && !(cfg!(windows) && part.contains(['\\', ':']))
    }) {
        return Err(Error::Folder);
    }
    Ok(PathBuf::from(path))
}

// Reject redirected parents, including links that point back into the same root.
fn entry(root: &Path, rest: &Path, create: bool) -> Result<PathBuf> {
    if fs::canonicalize(root).map_err(|_| Error::Folder)? != root {
        return Err(Error::Folder);
    }
    let mut dir = root.to_owned();
    for part in rest.parent().ok_or(Error::Folder)?.components() {
        let Component::Normal(name) = part else {
            return Err(Error::Folder);
        };
        dir.push(name);
        if create
            && let Err(e) = fs::create_dir(&dir)
            && e.kind() != io::ErrorKind::AlreadyExists
        {
            return Err(Error::Folder);
        }
        if !fs::symlink_metadata(&dir).is_ok_and(|m| m.is_dir() && !m.is_symlink())
            || fs::canonicalize(&dir).map_err(|_| Error::Folder)? != dir
        {
            return Err(Error::Folder);
        }
    }
    Ok(dir.join(rest.file_name().ok_or(Error::Folder)?))
}

fn holding(data: &Path, vault: &Path, reply: i64) -> Result<PathBuf> {
    let data = fs::canonicalize(data).map_err(|_| Error::Folder)?;
    if data.starts_with(vault) {
        return Err(Error::Forbidden);
    }
    let parent = entry(&data, Path::new("moved/item"), true)?;
    let folder = folders::create(parent.parent().ok_or(Error::Folder)?, &reply.to_string())?;
    folders::resolve(&folder)
}

#[derive(Serialize)]
pub struct Moved {
    id: i64,
    path: String,
    target: String,
    project: Option<i64>,
    chat: Option<i64>,
    reply: Option<i64>,
    forwarded: bool,
    #[serde(skip)]
    destination: Option<String>,
    #[serde(skip)]
    identity: Option<String>,
}

fn records(db: &Connection, vault: &str, id: Option<i64>) -> Result<Vec<Moved>> {
    let mut query = db.prepare(
        "SELECT m.id,m.path,m.target,i.project,i.chat,i.reply,i.destination,i.forwarded,i.identity
        FROM moves m LEFT JOIN move_info i ON i.entry=m.id
        WHERE m.vault=? AND i.restored IS NULL AND (?2 IS NULL OR m.id=?2) ORDER BY m.id DESC",
    )?;
    Ok(query
        .query_map(params![vault, id], |r| {
            let held: String = r.get(2)?;
            let forwarded: Option<String> = r.get(7)?;
            let key: Option<String> = r.get(8)?;
            let destination: Option<String> =
                if forwarded.is_some() && identity(Path::new(&held)).ok() != key {
                    r.get(6)?
                } else {
                    None
                };
            Ok(Moved {
                identity: key,
                id: r.get(0)?,
                path: r.get(1)?,
                target: if destination.is_some() {
                    forwarded.unwrap_or(held)
                } else {
                    held
                },
                project: r.get(3)?,
                chat: r.get(4)?,
                reply: r.get(5)?,
                forwarded: destination.is_some(),
                destination,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?)
}

pub fn moved(db: &Connection, vault: &str) -> Result<Vec<Moved>> {
    Ok(records(db, vault, None)?
        .into_iter()
        .filter(|row| fs::symlink_metadata(&row.target).is_ok())
        .collect())
}

fn source(row: &Moved, data: &Path, vault: &Path) -> Result<PathBuf> {
    let root = match &row.destination {
        Some(folder) => destination(folder, vault, data)?,
        None => data.join("moved"),
    };
    let printed = folders::printable(&root)?;
    let rest = Path::new(&row.target)
        .strip_prefix(printed)
        .map_err(|_| Error::Forbidden)?;
    let path = entry(&root, rest, false)?;
    if let Some(key) = &row.identity
        && &identity(&path)? != key
    {
        return Err(Error::Stale);
    }
    Ok(path)
}

/// Accepts any spelling of a folder. Later uses of the stored path go through `destination`.
fn choose(folder: &str, vault: &Path, data: &Path) -> Result<PathBuf> {
    let raw = Path::new(folder);
    if !raw.is_absolute() || raw.components().any(|p| matches!(p, Component::ParentDir)) {
        return Err(Error::Folder);
    }
    if !raw.try_exists().map_err(|_| Error::Folder)? {
        let parent =
            fs::canonicalize(raw.parent().ok_or(Error::Folder)?).map_err(|_| Error::Folder)?;
        let candidate = parent.join(raw.file_name().ok_or(Error::Folder)?);
        if !separate(&candidate, vault, data) {
            return Err(Error::Forbidden);
        }
        fs::create_dir(&candidate).map_err(|_| Error::Folder)?;
    }
    let dir = folders::resolve(folder)?;
    destination(&folders::printable(&dir)?, vault, data)
}

fn separate(path: &Path, vault: &Path, data: &Path) -> bool {
    [vault, data]
        .iter()
        .all(|root| !path.starts_with(root) && !root.starts_with(path))
}

/// A stored folder that now leads elsewhere is refused.
fn destination(folder: &str, vault: &Path, data: &Path) -> Result<PathBuf> {
    let dir = folders::resolve(folder)?;
    if !separate(&dir, vault, data) || folders::printable(&dir)? != folder {
        return Err(Error::Forbidden);
    }
    Ok(dir)
}

pub fn linked(db: &Connection, vault: &str, project: i64) -> Result<Option<String>> {
    use rusqlite::OptionalExtension;
    Ok(db
        .query_row(
            "SELECT folder FROM code_folders WHERE project=? AND vault=?",
            params![project, vault],
            |r| r.get(0),
        )
        .optional()?)
}

pub fn forward(
    db: &Connection,
    data: &Path,
    vault: &str,
    project: i64,
    chat: i64,
    folder: Option<&str>,
    ids: &[i64],
) -> Result<()> {
    let root = folders::resolve(vault)?;
    let cwd = crate::workspace::effective_folder(db, project, Some(chat))?;
    if !folders::resolve(&cwd)?.starts_with(&root) {
        return Err(Error::Forbidden);
    }
    let Some(folder) = folder else {
        db.execute(
            "DELETE FROM code_folders WHERE project=? AND vault=?",
            params![project, vault],
        )?;
        return Ok(());
    };
    let rows = ids
        .iter()
        .map(|id| {
            let row = records(db, vault, Some(*id))?.pop().ok_or(Error::Stale)?;
            if row.project != Some(project) || row.forwarded {
                return Err(Error::Stale);
            }
            let from = source(&row, data, &root)?;
            Ok((row, from))
        })
        .collect::<Result<Vec<_>>>()?;
    let dir = choose(folder, &root, data)?;
    let folder = folders::printable(&dir)?;
    db.execute(
        "INSERT INTO code_folders(project,vault,folder) VALUES(?,?,?)
        ON CONFLICT(project) DO UPDATE SET vault=excluded.vault,folder=excluded.folder",
        params![project, vault, folder],
    )?;
    for (row, from) in rows {
        let to = entry(&dir, &relative(&row.path)?, true)?;
        let name = to
            .file_name()
            .and_then(|v| v.to_str())
            .ok_or(Error::Folder)?;
        for index in 1..=1000 {
            let candidate = if index == 1 {
                to.clone()
            } else {
                to.with_file_name(format!("{name}-{index}"))
            };
            if fs::symlink_metadata(&candidate).is_ok() {
                if index == 1000 {
                    return Err(Error::Duplicate);
                }
                continue;
            }
            // Persist both locations before renaming. An interrupted transfer still in
            // holding takes precedence over an unrelated entry at the proposed name.
            let target = folders::printable(&candidate)?;
            db.execute(
                "UPDATE move_info SET destination=?,forwarded=? WHERE entry=?",
                params![folder, target, row.id],
            )?;
            if let Err(e) =
                crate::relocate::transfer(&from, &candidate, || renew(db, row.id, &candidate))
            {
                db.execute(
                    "UPDATE move_info SET destination=NULL,forwarded=NULL WHERE entry=?",
                    [row.id],
                )?;
                if e.kind() == io::ErrorKind::AlreadyExists && index < 1000 {
                    continue;
                }
                return Err(Error::Folder);
            }
            break;
        }
    }
    Ok(())
}

pub fn restore(
    db: &Connection,
    data: &Path,
    vault: &str,
    id: i64,
    chat: Option<i64>,
    reply: Option<i64>,
) -> Result<()> {
    let row = records(db, vault, Some(id))?.pop().ok_or(Error::Stale)?;
    if row.chat != chat || row.reply != reply {
        return Err(Error::Stale);
    }
    let root = folders::resolve(vault)?;
    let from = source(&row, data, &root)?;
    let home = entry(&root, &relative(&row.path)?, true)?;
    crate::relocate::transfer(&from, &home, || Ok(())).map_err(|e| {
        if e.kind() == io::ErrorKind::AlreadyExists {
            Error::Duplicate
        } else {
            Error::Folder
        }
    })?;
    if row.chat.is_some() {
        db.execute(
            "UPDATE move_info SET restored=unixepoch() WHERE entry=?",
            [id],
        )?;
    } else {
        db.execute("DELETE FROM moves WHERE id=?", [id])?;
    }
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
            "pip install requests",
            "python3 -m pip install example",
            "uv pip install example",
            "git -C Projects init",
            "curl --output=build.zip example.invalid",
            "Invoke-WebRequest example.invalid -OutFile app.zip",
            "Set-Content -Path main.py -Value hello",
            "pwsh -Command 'New-Item -Path app.js'",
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
            "git -C ../code init",
            "pip install -t ../code example",
            "Set-Content -Path note.md -Value hello",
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
             CREATE TABLE agent_replies(status TEXT,updated INTEGER);
             CREATE TABLE messages(id INTEGER,chat INTEGER);
             CREATE TABLE chats(id INTEGER,project INTEGER);
             INSERT INTO messages VALUES(7,2);
             INSERT INTO chats VALUES(2,3);",
        )
        .unwrap();
        db.execute_batch(include_str!("moves.sql")).unwrap();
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
            "Projects/new.png.exe",
            "receipts/abc.md.private-42.json",
            "receipts/debug.json",
            "app/package.json",
            "app/README.md",
            "app/.git/HEAD",
            "app/node_modules/a/README.md",
            "topic/plan.md",
            "topic/run.py",
            ".claude/x.json",
        ] {
            write(path);
        }
        let mut watch = Watch::default();
        assert!(
            guard
                .sweep(&db, &base, 7, &known, &mut watch, false)
                .is_empty()
        );
        // Another program can hold a new file for a moment.
        db.execute("DELETE FROM messages", []).unwrap();
        let failed = guard.sweep(&db, &base, 7, &known, &mut watch, false);
        assert!(failed.len() == 6 && failed.iter().all(|(_, target)| target.is_none()));
        db.execute("INSERT INTO messages VALUES(7,2)", []).unwrap();
        let mut names: Vec<_> = guard
            .sweep(&db, &base, 7, &known, &mut watch, false)
            .into_iter()
            .map(|(path, target)| {
                assert!(target.is_some());
                path
            })
            .collect();
        names.sort();
        assert_eq!(
            names,
            [
                "Projects/new.png.exe",
                "app/.git",
                "app/node_modules",
                "app/package.json",
                "receipts/debug.json",
                "topic/run.py"
            ]
        );
        for path in [
            "Projects/old.png",
            "Projects/new.png",
            "receipts/abc.md.private-42.json",
            "Projects/new.md",
            "topic/plan.md",
            ".claude/x.json",
        ] {
            assert!(guard.vault.join(path).exists(), "{path}");
        }
        assert!(guard.vault.join("app/README.md").exists());
        let vault = folders::printable(&guard.vault).unwrap();
        let app = moved(&db, &vault)
            .unwrap()
            .into_iter()
            .find(|m| m.path == "app/package.json")
            .unwrap();
        write("app/package.json");
        assert!(restore(&db, &base, &vault, app.id, Some(2), Some(7)).is_err());
        fs::rename(guard.vault.join("app/package.json"), base.join("conflict")).unwrap();
        restore(&db, &base, &vault, app.id, Some(2), Some(7)).unwrap();
        assert!(guard.vault.join("app/package.json").exists());
        assert_eq!(moved(&db, &vault).unwrap().len(), 5);
        fs::remove_dir_all(base).unwrap();
    }
}
