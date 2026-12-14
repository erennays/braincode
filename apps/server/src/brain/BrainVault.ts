import {
  type BrainInitVaultInput,
  type BrainListNotesInput,
  type BrainNoteSummary,
  type BrainReadNoteInput,
  type BrainRevertNoteInput,
  BrainVaultError,
  type BrainWriteNoteInput,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Stream from "effect/Stream";

import * as ServerSettings from "../serverSettings.ts";

const PROTECTED_BRAIN_ROOT_ENTRIES = [
  ".git",
  ".obsidian",
  ".agents",
  ".claude",
  ".kiro",
  ".vscode",
  ".trash",
  "node_modules",
  "receipts",
  "beyin.py",
  "AGENTS.md",
  "CLAUDE.md",
  "GEMINI.md",
] as const;

const PROTECTED_ROOT_SET = new Set(
  PROTECTED_BRAIN_ROOT_ENTRIES.map((entry) => entry.toLowerCase()),
);

const MAX_NOTE_SCAN_DEPTH = 6;
const MAX_NOTE_COUNT = 2000;
const GIT_OUTPUT_LIMIT_BYTES = 1_000_000;

export function expandVaultPath(
  rawPath: string,
  homeDirectory: string,
  path: Path.Path,
): string | null {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0) return null;
  if (trimmed === "~") return path.resolve(homeDirectory);
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.resolve(homeDirectory, trimmed.slice(2));
  }
  return path.resolve(trimmed);
}

export function isPathInsideBrainVault(
  candidatePath: string,
  configuredVaultPath: string,
  homeDirectory: string,
  path: Path.Path,
): boolean {
  const resolvedVault = expandVaultPath(configuredVaultPath, homeDirectory, path);
  if (resolvedVault === null) return false;
  const resolvedCandidate = expandVaultPath(candidatePath, homeDirectory, path);
  if (resolvedCandidate === null) return false;
  const relative = path.relative(resolvedVault, resolvedCandidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function normalizeBrainRelativePath(relativePath: string): string | null {
  const unified = relativePath.trim().replace(/\\/gu, "/").replace(/^\/+/u, "");
  if (unified.length === 0) return null;
  const segments = unified.split("/").filter((segment) => segment.length > 0 && segment !== ".");
  if (segments.length === 0) return null;
  if (segments.some((segment) => segment === "..")) return null;
  if (/^[A-Za-z]:/u.test(segments[0] ?? "")) return null;
  return segments.join("/");
}

export function isProtectedBrainRelativePath(relativePath: string): boolean {
  const normalized = normalizeBrainRelativePath(relativePath);
  if (normalized === null) return true;
  if (!normalized.toLowerCase().endsWith(".md")) return true;
  const segments = normalized.split("/");
  const rootSegment = (segments[0] ?? "").toLowerCase();
  if (PROTECTED_ROOT_SET.has(rootSegment)) return true;
  if (segments.some((segment) => segment.startsWith("."))) return true;
  return false;
}

function slugifyProjectName(projectName: string): string {
  return projectName
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

export function matchProjectNotePath(
  projectName: string | undefined,
  notes: ReadonlyArray<Pick<BrainNoteSummary, "relativePath">>,
): string | null {
  if (!projectName) return null;
  const slug = slugifyProjectName(projectName);
  if (!slug) return null;

  const preferredPaths = [`300-projects/${slug}.md`, `projects/${slug}.md`, `projeler/${slug}.md`];
  for (const preferred of preferredPaths) {
    const found = notes.find((note) => note.relativePath.toLowerCase() === preferred);
    if (found) return found.relativePath;
  }

  const byFileName = notes.find((note) => {
    const lastSlash = note.relativePath.lastIndexOf("/");
    const fileName = (
      lastSlash === -1 ? note.relativePath : note.relativePath.slice(lastSlash + 1)
    ).toLowerCase();
    return fileName === `${slug}.md`;
  });
  return byFileName?.relativePath ?? null;
}

function parseMarkdownTitle(content: string, relativePath: string): string {
  const lines = content.split(/\r?\n/u);
  let startIndex = 0;
  if (lines[0]?.trim() === "---") {
    const endFrontmatter = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
    if (endFrontmatter !== -1) {
      startIndex = endFrontmatter + 1;
    }
  }
  for (let index = startIndex; index < Math.min(lines.length, startIndex + 25); index++) {
    const line = (lines[index] ?? "").trim();
    const match = /^#\s+(.+)$/u.exec(line);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  const baseName = relativePath.split("/").at(-1) ?? relativePath;
  return baseName.replace(/\.md$/iu, "");
}

const runGit = Effect.fn("BrainVault.runGit")(function* (cwd: string, args: ReadonlyArray<string>) {
  const spawnerOption = yield* Effect.serviceOption(ChildProcessSpawner.ChildProcessSpawner);
  if (Option.isNone(spawnerOption)) {
    return null;
  }
  const spawner = spawnerOption.value;
  return yield* Effect.scoped(
    Effect.gen(function* () {
      // Note names are literal paths (`[x].md` must not glob), and unquoted output keeps
      // non-ASCII names comparable with what we scan from disk.
      const child = yield* spawner.spawn(
        ChildProcess.make("git", ["-c", "core.quotePath=false", "--literal-pathspecs", ...args], {
          cwd,
        }),
      );
      const [stdout, exitCode] = yield* Effect.all([
        child.stdout.pipe(
          Stream.decodeText(),
          Stream.mkString,
          Effect.map((text) =>
            text.length > GIT_OUTPUT_LIMIT_BYTES ? text.slice(0, GIT_OUTPUT_LIMIT_BYTES) : text,
          ),
        ),
        child.exitCode,
      ]);
      return { stdout, exitCode };
    }),
  ).pipe(Effect.orElseSucceed(() => null));
});

function parseGitDirtyFiles(porcelainOutput: string): ReadonlySet<string> {
  const dirty = new Set<string>();
  for (const rawLine of porcelainOutput.split(/\r?\n/u)) {
    if (rawLine.length < 4) continue;
    let filePart = rawLine.slice(3).trim();
    const arrowIndex = filePart.indexOf(" -> ");
    if (arrowIndex !== -1) {
      filePart = filePart.slice(arrowIndex + 4).trim();
    }
    if (filePart.startsWith('"') && filePart.endsWith('"') && filePart.length >= 2) {
      filePart = filePart.slice(1, -1);
    }
    const normalized = normalizeBrainRelativePath(filePart);
    if (normalized && !isProtectedBrainRelativePath(normalized)) {
      dirty.add(normalized);
    }
  }
  return dirty;
}

const collectMarkdownNotes = Effect.fn("BrainVault.collectMarkdownNotes")(function* (input: {
  readonly vaultRoot: string;
  readonly dirtyFiles: ReadonlySet<string>;
  readonly fileSystem: FileSystem.FileSystem;
  readonly path: Path.Path;
}) {
  const notes: Array<BrainNoteSummary> = [];
  const stack: Array<{
    readonly dirAbsolute: string;
    readonly dirRelative: string;
    readonly depth: number;
  }> = [{ dirAbsolute: input.vaultRoot, dirRelative: "", depth: 0 }];

  while (stack.length > 0 && notes.length < MAX_NOTE_COUNT) {
    const current = stack.pop();
    if (!current || current.depth > MAX_NOTE_SCAN_DEPTH) continue;
    const entries = yield* input.fileSystem
      .readDirectory(current.dirAbsolute)
      .pipe(Effect.orElseSucceed(() => [] as Array<string>));
    for (const entry of entries) {
      if (notes.length >= MAX_NOTE_COUNT) break;
      if (entry.startsWith(".")) continue;
      if (current.depth === 0 && PROTECTED_ROOT_SET.has(entry.toLowerCase())) continue;

      const childAbsolute = input.path.join(current.dirAbsolute, entry);
      const childRelative = current.dirRelative ? `${current.dirRelative}/${entry}` : entry;
      const stat = yield* input.fileSystem
        .stat(childAbsolute)
        .pipe(Effect.orElseSucceed(() => null));
      if (stat === null) continue;
      if (stat.type === "Directory") {
        stack.push({
          dirAbsolute: childAbsolute,
          dirRelative: childRelative,
          depth: current.depth + 1,
        });
        continue;
      }
      if (stat.type === "File" && entry.toLowerCase().endsWith(".md")) {
        const previewText = yield* input.fileSystem.readFileString(childAbsolute).pipe(
          Effect.map((text) => text.slice(0, 1024)),
          Effect.orElseSucceed(() => ""),
        );
        const modifiedAtMs = Math.max(0, Option.getOrNull(stat.mtime)?.getTime() ?? 0);
        notes.push({
          relativePath: childRelative,
          title: parseMarkdownTitle(previewText, childRelative),
          folder: current.dirRelative,
          modifiedAtMs,
          isDirty: input.dirtyFiles.has(childRelative),
        });
      }
    }
  }

  notes.sort((left, right) => right.modifiedAtMs - left.modifiedAtMs);
  return notes;
});

const getConfiguredVaultPath = Effect.fn("BrainVault.getConfiguredVaultPath")(function* () {
  const settingsOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  if (Option.isNone(settingsOption)) return "";
  return yield* settingsOption.value.getSettings.pipe(
    Effect.map((settings) => settings.brainVaultPath),
    Effect.orElseSucceed(() => ""),
  );
});

const resolveConfiguredVault = Effect.fn("BrainVault.resolveConfiguredVault")(function* () {
  const configuredPath = yield* getConfiguredVaultPath();
  const path = yield* Path.Path;
  const homeDirectory = yield* HostProcess.HomeDirectory;
  const resolvedPath = expandVaultPath(configuredPath, homeDirectory, path);
  if (resolvedPath === null) {
    return yield* new BrainVaultError({
      message: "Brain vault folder is not configured yet.",
      code: "not_configured",
    });
  }
  const fileSystem = yield* FileSystem.FileSystem;
  const stat = yield* fileSystem.stat(resolvedPath).pipe(Effect.orElseSucceed(() => null));
  if (stat === null || stat.type !== "Directory") {
    return yield* new BrainVaultError({
      message: `Brain vault folder "${resolvedPath}" was not found on disk.`,
      code: "not_found",
    });
  }
  return { configuredPath, resolvedPath, fileSystem, path };
});

const resolveSafeNoteTarget = Effect.fn("BrainVault.resolveSafeNoteTarget")(function* (
  relativePath: string,
) {
  const { resolvedPath, fileSystem, path } = yield* resolveConfiguredVault();
  const normalized = normalizeBrainRelativePath(relativePath);
  if (normalized === null || isProtectedBrainRelativePath(normalized)) {
    return yield* new BrainVaultError({
      message: `Path "${relativePath}" is protected or not a valid Markdown note inside the Brain vault.`,
      code: "protected_path",
    });
  }
  const absolutePath = path.resolve(resolvedPath, normalized);
  const relBack = path.relative(resolvedPath, absolutePath);
  if (relBack === "" || relBack.startsWith("..") || path.isAbsolute(relBack)) {
    return yield* new BrainVaultError({
      message: `Path "${relativePath}" resolves outside the Brain vault.`,
      code: "invalid_path",
    });
  }
  return { resolvedPath, normalized, absolutePath, fileSystem, path };
});

const buildVaultStatus = Effect.fn("BrainVault.buildVaultStatus")(function* (
  configuredPath: string,
  resolvedPath: string | null,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (resolvedPath === null) {
    return {
      status: {
        configuredPath,
        resolvedPath: null,
        exists: false,
        isGitRepo: false,
        changedFiles: [],
        noteCount: 0,
        protectedEntries: [...PROTECTED_BRAIN_ROOT_ENTRIES],
      },
      dirtyFiles: new Set(),
      notes: [],
    };
  }

  const stat = yield* fileSystem.stat(resolvedPath).pipe(Effect.orElseSucceed(() => null));
  if (stat === null || stat.type !== "Directory") {
    return {
      status: {
        configuredPath,
        resolvedPath,
        exists: false,
        isGitRepo: false,
        changedFiles: [],
        noteCount: 0,
        protectedEntries: [...PROTECTED_BRAIN_ROOT_ENTRIES],
      },
      dirtyFiles: new Set(),
      notes: [],
    };
  }

  const gitExists = yield* fileSystem
    .exists(path.join(resolvedPath, ".git"))
    .pipe(Effect.orElseSucceed(() => false));
  const gitStatusResult = gitExists
    ? yield* runGit(resolvedPath, ["status", "--porcelain", "-uall"])
    : null;
  const dirtyFiles =
    gitStatusResult && gitStatusResult.exitCode === 0
      ? parseGitDirtyFiles(gitStatusResult.stdout)
      : new Set<string>();

  const notes = yield* collectMarkdownNotes({
    vaultRoot: resolvedPath,
    dirtyFiles,
    fileSystem,
    path,
  });

  return {
    status: {
      configuredPath,
      resolvedPath,
      exists: true,
      isGitRepo: gitExists,
      changedFiles: [...dirtyFiles].toSorted(),
      noteCount: notes.length,
      protectedEntries: [...PROTECTED_BRAIN_ROOT_ENTRIES],
    },
    dirtyFiles,
    notes,
  };
});

export const getStatus = Effect.fn("BrainVault.getStatus")(function* () {
  const configuredPath = yield* getConfiguredVaultPath();
  const path = yield* Path.Path;
  const homeDirectory = yield* HostProcess.HomeDirectory;
  const resolvedPath = expandVaultPath(configuredPath, homeDirectory, path);
  const { status } = yield* buildVaultStatus(configuredPath, resolvedPath);
  return status;
});

const writeFileIfMissing = Effect.fn("BrainVault.writeFileIfMissing")(function* (
  filePath: string,
  content: string,
  fileSystem: FileSystem.FileSystem,
) {
  const alreadyExists = yield* fileSystem.exists(filePath).pipe(Effect.orElseSucceed(() => true));
  if (alreadyExists) return;
  yield* fileSystem.writeFileString(filePath, content).pipe(
    Effect.mapError(
      (cause) =>
        new BrainVaultError({
          message: `Failed to write starter file "${filePath}": ${String(cause)}`,
          code: "io_error",
        }),
    ),
  );
});

export const initVault = Effect.fn("BrainVault.initVault")(function* (input: BrainInitVaultInput) {
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const homeDirectory = yield* HostProcess.HomeDirectory;
  const resolvedPath = expandVaultPath(input.path, homeDirectory, path);
  if (resolvedPath === null) {
    return yield* new BrainVaultError({
      message: "Please provide a valid Brain vault path.",
      code: "invalid_path",
    });
  }

  for (const folder of ["Projects", "Knowledge", "Sessions"]) {
    yield* fileSystem.makeDirectory(path.join(resolvedPath, folder), { recursive: true }).pipe(
      Effect.mapError(
        (cause) =>
          new BrainVaultError({
            message: `Failed to create Brain vault folder "${resolvedPath}": ${String(cause)}`,
            code: "io_error",
          }),
      ),
    );
  }

  yield* writeFileIfMissing(
    path.join(resolvedPath, "README.md"),
    [
      "# Brain Vault",
      "",
      "Bu kasa Markdown dosyalarıyla çalışan kişisel ikinci beynindir (Obsidian ve BrainCode ile uyumludur).",
      "",
      "- `Projects/`: Her kod projesine bağlı kararlar ve durum notları",
      "- `Knowledge/`: Kalıcı öğrenimler ve referans notları",
      "- `Sessions/`: Oturum özetleri ve sıradaki adımlar",
      "",
    ].join("\n"),
    fileSystem,
  );
  yield* writeFileIfMissing(
    path.join(resolvedPath, "Sessions", "Last-Session.md"),
    "# Son Oturumlar\n\nHenüz kayıtlı oturum özeti yok.\n",
    fileSystem,
  );
  yield* writeFileIfMissing(
    path.join(resolvedPath, ".gitignore"),
    [".obsidian/workspace*.json", ".trash/", "node_modules/", ".DS_Store", ""].join("\n"),
    fileSystem,
  );

  if (input.initGit !== false) {
    const hasGit = yield* fileSystem
      .exists(path.join(resolvedPath, ".git"))
      .pipe(Effect.orElseSucceed(() => false));
    if (!hasGit) {
      yield* runGit(resolvedPath, ["init", "--initial-branch=main"]);
    }
  }

  const settingsOption = yield* Effect.serviceOption(ServerSettings.ServerSettingsService);
  if (Option.isSome(settingsOption)) {
    yield* settingsOption.value
      .updateSettings({ brainVaultPath: input.path.trim() })
      .pipe(Effect.ignore);
  }

  const { status } = yield* buildVaultStatus(input.path.trim(), resolvedPath);
  return status;
});

export const listNotes = Effect.fn("BrainVault.listNotes")(function* (input: BrainListNotesInput) {
  const configuredPath = yield* getConfiguredVaultPath();
  const path = yield* Path.Path;
  const fileSystem = yield* FileSystem.FileSystem;
  const homeDirectory = yield* HostProcess.HomeDirectory;
  const resolvedPath = expandVaultPath(configuredPath, homeDirectory, path);
  const { status, notes } = yield* buildVaultStatus(configuredPath, resolvedPath);

  const query = input.query?.trim().toLowerCase() ?? "";
  const filtered =
    query.length === 0
      ? notes
      : notes.filter(
          (note) =>
            note.title.toLowerCase().includes(query) ||
            note.relativePath.toLowerCase().includes(query),
        );

  const matchedProjectNote = matchProjectNotePath(input.projectName, notes);
  const legacyProjectsDirExists =
    resolvedPath !== null &&
    (yield* fileSystem
      .exists(path.join(resolvedPath, "300-Projects"))
      .pipe(Effect.orElseSucceed(() => false)));

  return {
    vault: status,
    notes: filtered,
    matchedProjectNote,
    defaultProjectsFolder: legacyProjectsDirExists ? "300-Projects" : "Projects",
  };
});

export const readNote = Effect.fn("BrainVault.readNote")(function* (input: BrainReadNoteInput) {
  const { resolvedPath, normalized, absolutePath, fileSystem } = yield* resolveSafeNoteTarget(
    input.relativePath,
  );
  const stat = yield* fileSystem.stat(absolutePath).pipe(Effect.orElseSucceed(() => null));
  if (stat === null || stat.type !== "File") {
    return yield* new BrainVaultError({
      message: `Note "${normalized}" was not found.`,
      code: "not_found",
    });
  }
  const content = yield* fileSystem.readFileString(absolutePath).pipe(
    Effect.mapError(
      (cause) =>
        new BrainVaultError({
          message: `Failed to read note "${normalized}": ${String(cause)}`,
          code: "io_error",
        }),
    ),
  );
  const gitStatus = yield* runGit(resolvedPath, ["status", "--porcelain", "--", normalized]);
  const isDirty = Boolean(
    gitStatus && gitStatus.exitCode === 0 && gitStatus.stdout.trim().length > 0,
  );
  return {
    relativePath: normalized,
    title: parseMarkdownTitle(content, normalized),
    content,
    modifiedAtMs: Math.max(0, Option.getOrNull(stat.mtime)?.getTime() ?? 0),
    isDirty,
  };
});

export const writeNote = Effect.fn("BrainVault.writeNote")(function* (input: BrainWriteNoteInput) {
  const { resolvedPath, normalized, absolutePath, fileSystem, path } = yield* resolveSafeNoteTarget(
    input.relativePath,
  );
  if (input.expectedModifiedAtMs !== undefined) {
    const current = yield* fileSystem.stat(absolutePath).pipe(Effect.orElseSucceed(() => null));
    const currentModifiedAtMs =
      current === null ? null : Math.max(0, Option.getOrNull(current.mtime)?.getTime() ?? 0);
    if (currentModifiedAtMs !== input.expectedModifiedAtMs) {
      return yield* new BrainVaultError({
        message:
          input.expectedModifiedAtMs === null
            ? `Note "${normalized}" already exists.`
            : `Note "${normalized}" changed on disk since it was opened.`,
        code: "conflict",
      });
    }
  }
  const parentDir = path.dirname(absolutePath);
  yield* fileSystem.makeDirectory(parentDir, { recursive: true }).pipe(
    Effect.mapError(
      (cause) =>
        new BrainVaultError({
          message: `Failed to create folder for note "${normalized}": ${String(cause)}`,
          code: "io_error",
        }),
    ),
  );
  yield* fileSystem.writeFileString(absolutePath, input.content).pipe(
    Effect.mapError(
      (cause) =>
        new BrainVaultError({
          message: `Failed to save note "${normalized}": ${String(cause)}`,
          code: "io_error",
        }),
    ),
  );
  const stat = yield* fileSystem.stat(absolutePath).pipe(Effect.orElseSucceed(() => null));
  const gitStatus = yield* runGit(resolvedPath, ["status", "--porcelain", "--", normalized]);
  const isDirty = Boolean(
    gitStatus && gitStatus.exitCode === 0 && gitStatus.stdout.trim().length > 0,
  );
  return {
    relativePath: normalized,
    title: parseMarkdownTitle(input.content, normalized),
    modifiedAtMs: Math.max(0, Option.getOrNull(stat?.mtime ?? Option.none())?.getTime() ?? 0),
    isDirty,
  };
});

export const revertNote = Effect.fn("BrainVault.revertNote")(function* (
  input: BrainRevertNoteInput,
) {
  const { resolvedPath, normalized, absolutePath, fileSystem, path } = yield* resolveSafeNoteTarget(
    input.relativePath,
  );
  const gitExists = yield* fileSystem
    .exists(path.join(resolvedPath, ".git"))
    .pipe(Effect.orElseSucceed(() => false));
  if (!gitExists) {
    return yield* new BrainVaultError({
      message: "Brain vault is not a Git repository.",
      code: "not_git_repo",
    });
  }

  const checkout = yield* runGit(resolvedPath, ["checkout", "--", normalized]);
  if (!checkout || checkout.exitCode !== 0) {
    return yield* new BrainVaultError({
      message: `Unable to revert "${normalized}" from Git history.`,
      code: "io_error",
    });
  }

  const content = yield* fileSystem.readFileString(absolutePath).pipe(
    Effect.mapError(
      (cause) =>
        new BrainVaultError({
          message: `Failed to read reverted note "${normalized}": ${String(cause)}`,
          code: "io_error",
        }),
    ),
  );
  return {
    relativePath: normalized,
    content,
    reverted: true,
  };
});
