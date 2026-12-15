// @effect-diagnostics nodeBuiltinImport:off -- Sync rule: the agent hook CLI runs it before Effect loads.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

const ALLOWED_PREFIXES = [
  ".obsidian/",
  ".claude/",
  ".agents/",
  ".kiro/",
  ".codex/",
  ".opencode/",
  ".omp/",
  ".pi/",
  ".githooks/",
  ".git/",
  ".trash/",
];
const ALLOWED_FILES = new Set([
  ".gitignore",
  ".gitattributes",
  ".beyin-preferences.json",
  ".beyin-exclusions.json",
  ".beyin-runtime.json",
  ".beyin-version",
  "beyin.py",
  "Beyni Guncelle.cmd",
  "Beyni Güncelle.command",
  "Beyni Güncelle.sh",
  "Beyni Güncelle.desktop",
]);
const ALLOWED_EXTENSIONS = [".md", ".canvas", ".base"];
/** Brain's own lock and runtime files, and editors' swap files, are not the agent's work. */
const ALLOWED_NAMES = [/^\.beyin-[^/]*$/, /\.sw[op]$/];

const VAULT_COMMANDS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^gh\s+repo\s+clone\b/, "git clone"],
  [/^(npm|pnpm|yarn|bun)\s+(install|i|add|ci|create|init)\b/, "package install"],
  [/^npx\s+(create-|degit|giget)/, "project scaffold"],
  [/^(npm|pnpm|yarn|bun)\s+(x|dlx)\s+create-/, "project scaffold"],
  [/^pip3?\s+install\b.*(\s-t\s|--target|\s-e\s|--editable)/, "local pip install"],
  [/^uv\s+(init|add|venv|sync)\b/, "uv setup"],
  [/^(python3?\s+-m\s+venv\b|virtualenv\b)/, "virtual environment"],
  [/^cargo\s+(new|init|add|build)\b/, "cargo"],
  [/^go\s+(mod\s+init|get)\b/, "go module"],
  [/^wget\b/, "wget download"],
  [/^curl\b[^|;&]*\s(-[a-zA-Z]*[oO]|--output|--remote-name)\b/, "curl download"],
  [/^(yt-dlp|youtube-dl|aria2c)\b/, "download"],
  [/^(unzip\b|7z\s+x\b|tar\s+-?[a-z]*x)/, "archive extraction"],
  [/^(make|cmake|gcc|g\+\+|cc|clang)\b/, "build"],
];

const READ_TOOLS =
  /^(read|view_file|list_dir|grep|glob|grep_search|find_by_name|codebase_search|view_.*|read_.*)$/i;
const SHELL_TOOLS = new Set([
  "bash",
  "shell",
  "exec_command",
  "local_shell",
  "run_command",
  "run_terminal_command",
]);
const PATH_KEYS = [
  "file_path",
  "path",
  "notebook_path",
  "TargetFile",
  "AbsolutePath",
  "targetFile",
  "absolutePath",
  "filePath",
];
const COMMAND_PREFIXES = new Set(["sudo", "env", "command", "exec", "time"]);
const SHELLS = new Set(["bash", "sh", "zsh", "dash"]);
const HEREDOC = /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?^\s*\2\s*$/gm;
const PATCH_PATHS = /^\*\*\* (?:Add File|Update File|Move to):\s*(.+)$/gm;
const SHELL_BLOCK = /^(?:if|for|while|until|case|select|function|\{.*|\(.*|.*\(\).*)$/;
const ASSIGNMENT = /^[A-Za-z_]\w*=/;
const UNKNOWN_DIR = "/\0unknown";
/** A variable value `resolveWord` never resolves. */
const UNKNOWN_VALUE = "`";
/** What may follow `cd <folder>` without being able to stop it. */
const HARMLESS_REDIRECTS = /^(?:[12]?> \/dev\/null ?)*$/;

const expandHome = (value: string) =>
  value === "~"
    ? NodeOS.homedir()
    : value.startsWith("~/")
      ? NodePath.join(NodeOS.homedir(), value.slice(2))
      : value;

/** Where a path really is: symlinks of its nearest existing ancestor resolved, the rest appended. */
function realLocation(target: string): string {
  try {
    return NodeFS.realpathSync(target);
  } catch {
    const parent = NodePath.dirname(target);
    return parent === target
      ? target
      : NodePath.join(realLocation(parent), NodePath.basename(target));
  }
}

const resolveVault = (vaultRoot: string) => realLocation(NodePath.resolve(expandHome(vaultRoot)));

/** Whether a relative path climbs out of its base; a name like `..cache` does not. */
export const leavesFolder = (relative: string) =>
  /^\.\.(?:[\\/]|$)/.test(relative) || NodePath.isAbsolute(relative);

function vaultRelative(vault: string, target: string): string | null {
  const relative = NodePath.relative(vault, realLocation(NodePath.resolve(target)));
  if (leavesFolder(relative)) return null;
  return relative.split(NodePath.sep).join("/");
}

function isProtectedIn(vault: string, target: string): boolean {
  const relative = vaultRelative(vault, target);
  if (relative === null || relative === "") return false;
  if (ALLOWED_FILES.has(relative)) return false;
  if (ALLOWED_PREFIXES.some((prefix) => `${relative}/`.startsWith(prefix))) return false;
  const name = NodePath.basename(relative).toLowerCase();
  if (ALLOWED_NAMES.some((pattern) => pattern.test(name))) return false;
  return !ALLOWED_EXTENSIONS.some((extension) => name.endsWith(extension));
}

export function isProtectedPath(vaultRoot: string, target: string): boolean {
  return isProtectedIn(resolveVault(vaultRoot), target);
}

const insideVault = (vault: string, target: string) => vaultRelative(vault, target) !== null;

/** A shell word as a path, or null when it holds a variable this rule cannot know. */
function resolveWord(word: string, cwd: string, vars: Map<string, string>): string | null {
  let value = word
    .trim()
    .replace(/^['"]|['"]$/g, "")
    .replace(/\$\(pwd\)|`pwd`|\$\{PWD\}|\$PWD\b/g, () => cwd);
  for (const [name, replacement] of [...vars].sort((a, b) => b[0].length - a[0].length)) {
    value = value.replaceAll(`\${${name}}`, replacement).replaceAll(`$${name}`, replacement);
  }
  value = expandHome(value).replace(
    /\$\{(\w+)\}|\$(\w+)/g,
    (whole, braced: string | undefined, bare: string | undefined) =>
      process.env[braced ?? bare ?? ""] ?? whole,
  );
  if (value.includes("$") || value.includes("`")) return null;
  return NodePath.isAbsolute(value) ? value : NodePath.join(cwd, value);
}

interface SimpleCommand {
  readonly tokens: string[];
  /** The next command runs only if this one succeeds (`&&`). */
  readonly andThen: boolean;
  /** It runs in the shell itself, whatever the commands around it do. */
  readonly certain: boolean;
}

/** Splits a shell line into simple commands on `; & | newline`, honouring quotes. */
function splitCommands(command: string): SimpleCommand[] {
  const text = command.replace(
    HEREDOC,
    (_whole, _quote, tag: string, rest: string) => `<<${tag}${rest}`,
  );
  const commands: SimpleCommand[] = [];
  let current: string[] = [];
  let word = "";
  let inWord = false;
  let quote: "'" | '"' | null = null;
  let before = ";";
  // Inside `$(…)`, `(…)` or backticks a command runs in a subshell, not in this shell.
  let depth = 0;
  let backtick = false;
  let startsNested = false;
  const nest = (index: number) => {
    const char = text[index];
    if (char === "`") backtick = !backtick;
    else if (char === "(" && (quote === null || text[index - 1] === "$")) depth++;
    else if (char === ")" && depth > 0) depth--;
  };
  const endWord = () => {
    if (inWord) current.push(word);
    word = "";
    inWord = false;
  };
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (quote !== null) {
      if (char === quote) quote = null;
      else if (quote === '"' && char === "\\" && index + 1 < text.length) word += text[++index];
      else {
        if (quote === '"') nest(index);
        word += char;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      inWord = true;
    } else if (char === "\\" && index + 1 < text.length) {
      word += text[++index];
      inWord = true;
    } else if (char === ";" || char === "&" || char === "|" || char === "\n") {
      endWord();
      const andThen = char === "&" && text[index + 1] === "&";
      const separator = text[index + 1] === char && char !== "\n" ? char + char : char;
      index += separator.length - 1;
      if (current.length > 0) {
        const certain = !startsNested && /^[;\n]/.test(before) && /^(?:[;\n]|&&)/.test(separator);
        commands.push({ tokens: current, andThen, certain });
        before = separator;
      } else if (separator !== "\n") {
        before = separator;
      }
      current = [];
      startsNested = depth > 0 || backtick;
    } else if (char === ">") {
      // `x>file` is a redirect too: the operator starts its own word, after an fd digit.
      const fd = /^[0-9]$/.test(word) ? word : "";
      if (fd === "") endWord();
      word = `${fd}>`;
      if (text[index + 1] === ">") word += text[++index];
      inWord = true;
      endWord();
    } else if (char === " " || char === "\t" || char === "\r") {
      endWord();
    } else {
      nest(index);
      word += char;
      inWord = true;
    }
  }
  if (quote !== null) {
    return text
      .split(/&&|\|\||;|\n|\|/)
      .map((part) => part.trim().split(/\s+/).filter(Boolean))
      .filter((part) => part.length > 0)
      .map((tokens) => ({ tokens, andThen: false, certain: false }));
  }
  endWord();
  if (current.length > 0) {
    commands.push({
      tokens: current,
      andThen: false,
      certain: !startsNested && /^[;\n]/.test(before),
    });
  }
  // Inside a block, a subshell or a function, nothing is sure to run here.
  return commands.some(({ tokens }) => SHELL_BLOCK.test(tokens[0]!))
    ? commands.map((entry) => ({ ...entry, certain: false }))
    : commands;
}

function assign(vars: Map<string, string>, token: string, cwd: string) {
  const [name, value = ""] = [
    token.slice(0, token.indexOf("=")),
    token.slice(token.indexOf("=") + 1),
  ];
  if (/^[/~$.`]/.test(value)) {
    vars.set(name, resolveWord(value, cwd, vars) ?? UNKNOWN_VALUE);
  } else {
    vars.set(name, value);
  }
}

function writeTargets(tokens: string[], cwd: string, vars: Map<string, string>): string[] {
  const targets: string[] = [];
  tokens.forEach((token, index) => {
    const redirect = /^[0-9]?>{1,2}(.*)$/.exec(token);
    if (redirect === null || token.startsWith("2>&") || token.startsWith(">&")) return;
    const target = redirect[1] || tokens[index + 1] || "";
    if (target !== "" && !token.startsWith("2>")) targets.push(target);
  });
  const [program] = tokens;
  if (program === "tee" || program === "touch") {
    targets.push(...tokens.slice(1).filter((token) => !token.startsWith("-")));
  } else if (
    (program === "cp" ||
      program === "mv" ||
      program === "ln" ||
      program === "install" ||
      program === "rsync") &&
    tokens.length > 2
  ) {
    const destination = tokens.at(-1)!;
    const resolved = resolveWord(destination, cwd, vars);
    if (
      resolved !== null &&
      NodeFS.existsSync(resolved) &&
      NodeFS.statSync(resolved).isDirectory()
    ) {
      for (const source of tokens.slice(1, -1).filter((token) => !token.startsWith("-"))) {
        targets.push(NodePath.join(resolved, NodePath.basename(source)));
      }
    } else {
      targets.push(destination);
    }
  }
  if (program === "curl" || program === "wget") {
    tokens.forEach((token, index) => {
      const takesFile = ["--output", "-O", "-P"].includes(token) || /^-[a-zA-Z]*o$/.test(token);
      if (takesFile && index + 1 < tokens.length) targets.push(tokens[index + 1]!);
    });
  }
  return targets;
}

/** One state the shell may be in: its folder, and the variables as assigned there. */
interface ShellState {
  readonly cwd: string;
  readonly vars: Map<string, string>;
}

// Each state costs synchronous path lookups, and this runs inside the server for Claude.
const MAX_SHELL_STATES = 64;
const TOO_MANY_STATES = "a command with too many folder changes to check";

/** Whether `cd` into this path works: a folder that is there and may be entered. */
function canEnter(path: string): boolean {
  try {
    NodeFS.accessSync(path, NodeFS.constants.X_OK);
    return NodeFS.statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function distinctStates(states: ReadonlyArray<ShellState>): ShellState[] {
  return [
    ...new Map(
      states.map((state) => [JSON.stringify([state.cwd, ...state.vars]), state] as const),
    ).values(),
  ];
}

function checkCommandIn(
  vault: string,
  command: string,
  startCwd: string,
  startVars: Map<string, string>,
): string | null {
  // Every state a command may run in: a failed `cd` leaves the shell where it was.
  let states: ShellState[] = [{ cwd: startCwd, vars: new Map(startVars) }];
  let afterCd: ShellState[] | null = null;
  for (const { tokens: words, andThen, certain } of splitCommands(command)) {
    let here: ShellState[] = afterCd ?? states;
    if (!andThen) afterCd = null;
    let tokens = words;
    const setVariable = (token: string, sure: boolean) => {
      const name = token.slice(0, token.indexOf("="));
      const assigned = here.map(({ cwd, vars }) => {
        const next = new Map(vars);
        assign(next, token, cwd);
        return { cwd, vars: next };
      });
      // An assignment that may not run, or whose value can't be read, keeps the old value too. That
      // matters only where a path in either one is used.
      const used = new RegExp(`\\$\\{?${name}\\b`).test(command);
      const isPath = (state: ShellState) => state.vars.get(name)?.startsWith("/") === true;
      const unread = assigned.some(({ vars }) => vars.get(name) === UNKNOWN_VALUE);
      const fork = (!sure || unread) && used && [...here, ...assigned].some(isPath);
      const replaced = new Set(fork ? [] : here);
      const going = new Set(fork && unread ? [...here, ...assigned] : assigned);
      states = distinctStates([...states.filter((state) => !replaced.has(state)), ...assigned]);
      here = states.filter((state) => going.has(state));
      if (andThen) afterCd = here;
    };
    while (tokens.length > 0 && ASSIGNMENT.test(tokens[0]!)) {
      if (tokens.length === 1 || tokens[1] === "export" || /\$\(|`/.test(tokens[0]!)) {
        setVariable(tokens[0]!, certain);
      }
      tokens = tokens.slice(1);
    }
    const exported = tokens[0] === "export" ? tokens[1] : undefined;
    if (exported !== undefined && ASSIGNMENT.test(exported)) {
      setVariable(exported, certain && words.length === 2);
      if (states.length > MAX_SHELL_STATES) return TOO_MANY_STATES;
      continue;
    }
    while (tokens.length > 0 && (COMMAND_PREFIXES.has(tokens[0]!) || ASSIGNMENT.test(tokens[0]!))) {
      tokens = tokens.slice(1);
    }
    if (states.length > MAX_SHELL_STATES) return TOO_MANY_STATES;
    if (tokens.length === 0) continue;
    if (tokens[0] === "cd") {
      const next: ShellState[] = here.map(({ cwd, vars }) => ({
        cwd:
          tokens.length > 1
            ? (resolveWord(tokens[1]!, cwd, vars) ?? UNKNOWN_DIR)
            : NodeOS.homedir(),
        vars: new Map(vars),
      }));
      // Only a plain `cd` that surely ran and worked takes the old folder out.
      const sure =
        certain && words[0] === "cd" && HARMLESS_REDIRECTS.test(words.slice(2).join(" "));
      const left = new Set(sure ? here.filter((_state, index) => canEnter(next[index]!.cwd)) : []);
      states = distinctStates([...states.filter((state) => !left.has(state)), ...next]);
      if (states.length > MAX_SHELL_STATES) return TOO_MANY_STATES;
      if (andThen) afterCd = states.filter((state) => next.includes(state));
      continue;
    }
    for (const { cwd, vars } of here) {
      const reason = checkSimpleCommand(vault, tokens, cwd, vars);
      if (reason !== null) return reason;
    }
  }
  return null;
}

function checkSimpleCommand(
  vault: string,
  tokens: string[],
  cwd: string,
  vars: Map<string, string>,
): string | null {
  const [program] = tokens;
  if (SHELLS.has(program!)) {
    const flag = tokens.findIndex((token) => /^-[a-z]*c[a-z]*$/.test(token));
    const script = flag >= 0 ? tokens[flag + 1] : undefined;
    if (script !== undefined) return checkCommandIn(vault, script, cwd, vars);
  }
  const line = tokens.join(" ");
  if (/^(git|gh\s+repo)\s+clone\b/.test(line)) {
    const args = tokens.filter((token) => !token.startsWith("-"));
    const rest = args.slice(args.indexOf("clone") + 1);
    const target = rest.length >= 2 ? resolveWord(rest[1]!, cwd, vars) : cwd;
    return target !== null && insideVault(vault, target)
      ? `git clone into the vault (${target})`
      : null;
  }
  if (insideVault(vault, cwd)) {
    for (const [pattern, label] of VAULT_COMMANDS) {
      if (pattern.test(line)) return `${label} in the vault: ${line.slice(0, 80)}`;
    }
  }
  for (const target of writeTargets(tokens, cwd, vars)) {
    if (target === "/dev/null" || target === "/dev/stderr" || target === "/dev/stdout") continue;
    const resolved = resolveWord(target, cwd, vars);
    if (resolved !== null && isProtectedIn(vault, resolved)) return `writing a file (${resolved})`;
  }
  return null;
}

export function checkCommand(vaultRoot: string, command: string, cwd: string): string | null {
  return checkCommandIn(resolveVault(vaultRoot), command, cwd, new Map());
}

function checkPatchIn(vault: string, patch: string, cwd: string): string | null {
  for (const match of patch.matchAll(PATCH_PATHS)) {
    const target = NodePath.resolve(cwd, expandHome(match[1]!.trim()));
    if (isProtectedIn(vault, target)) return `writing a file (${target})`;
  }
  return null;
}

export function checkPatch(vaultRoot: string, patch: string, cwd: string): string | null {
  return checkPatchIn(resolveVault(vaultRoot), patch, cwd);
}

const textOf = (value: unknown) =>
  typeof value === "string"
    ? value
    : Array.isArray(value)
      ? value.map(String).join(" ")
      : undefined;

export interface BrainGuardToolCall {
  readonly name: string;
  readonly input: unknown;
  readonly cwd: string;
}

/** Why this tool call may not run in the vault, or null. A rule failure allows the call. */
export function checkToolCall(vaultRoot: string, call: BrainGuardToolCall): string | null {
  try {
    if (READ_TOOLS.test(call.name)) return null;
    const input =
      typeof call.input === "string"
        ? { command: call.input }
        : ((call.input ?? {}) as Record<string, unknown>);
    const vault = resolveVault(vaultRoot);
    const name = call.name.toLowerCase();
    if (SHELL_TOOLS.has(name)) {
      const raw = input["command"] ?? input["CommandLine"] ?? input["cmd"];
      const command =
        Array.isArray(raw) &&
        raw.length >= 3 &&
        SHELLS.has(String(raw[0])) &&
        /^-[a-z]*c[a-z]*$/.test(String(raw[1]))
          ? String(raw[2])
          : textOf(raw);
      const workdir = textOf(input["Cwd"] ?? input["cwd"] ?? input["workdir"]);
      const cwd =
        workdir === undefined ? call.cwd : NodePath.resolve(call.cwd, expandHome(workdir));
      return command === undefined ? null : checkCommandIn(vault, command, cwd, new Map());
    }
    if (name === "apply_patch") {
      const patch = textOf(input["command"] ?? input["input"] ?? input["patch"]);
      return patch === undefined ? null : checkPatchIn(vault, patch, call.cwd);
    }
    for (const key of PATH_KEYS) {
      const value = input[key];
      if (typeof value !== "string" || value === "") continue;
      const target = NodePath.resolve(call.cwd, expandHome(value));
      if (isProtectedIn(vault, target)) return `writing a file (${target})`;
    }
    return null;
  } catch {
    return null;
  }
}

export function brainGuardDenyMessage(input: {
  readonly vaultRoot: string;
  readonly reason: string;
  readonly codeFolder: string | null;
}): string {
  const tail =
    input.codeFolder === null
      ? "Do not retry inside the vault. BrainCode is asking the user to choose a project folder for code; stop and wait for their answer."
      : `Do this in ${input.codeFolder} instead; the chat stays in Brain. Only notes (.md) go in the vault.`;
  return `BrainCode keeps code and files out of the Brain vault (${input.vaultRoot}). Blocked: ${input.reason}. ${tail}`;
}

export interface BrainGuardScope {
  readonly vaultRoot: string;
  readonly codeFolder: string | null;
}

/** The guard for a thread working in `cwd`, or undefined when it works outside the Brain vault. */
export function brainGuardFor(input: {
  readonly cwd: string;
  readonly vaultSetting: string;
  readonly folderPaths: ReadonlyArray<string>;
}): BrainGuardScope | undefined {
  if (input.vaultSetting.trim() === "") return undefined;
  const vaultRoot = resolveVault(input.vaultSetting.trim());
  if (!insideVault(vaultRoot, input.cwd)) return undefined;
  const codeFolder = input.folderPaths.find((path) => !insideVault(vaultRoot, path));
  return { vaultRoot, codeFolder: codeFolder ?? null };
}
