import {
  type BrainGuardScope,
  brainGuardDenyMessage,
  checkToolCall,
} from "@t3tools/shared/brainGuard";

interface HookInput {
  readonly cwd?: unknown;
  readonly tool_name?: unknown;
  readonly tool_input?: unknown;
}

/** The scope whose thread folder is `cwd` or holds it; Codex runs hooks in the thread's folder. */
function scopeFor(
  scopes: Record<string, BrainGuardScope>,
  cwd: string,
): BrainGuardScope | undefined {
  const owner = Object.keys(scopes)
    .filter(
      (folder) => cwd === folder || cwd.startsWith(folder.endsWith("/") ? folder : `${folder}/`),
    )
    .toSorted((a, b) => b.length - a.length)[0];
  return owner === undefined ? undefined : scopes[owner];
}

/**
 * Codex's PreToolUse hook: `__brain-guard --scopes <file>`. Exit 2 with the reason on stderr
 * refuses the tool call; anything unreadable allows it, so the guard never locks Codex out.
 */
export function runBrainGuardCli(
  argv: ReadonlyArray<string>,
  stdin: string,
  readFile: (file: string) => string | undefined,
): { readonly exitCode: 0 | 2; readonly stderr: string } {
  try {
    const scopesFile = argv[argv.indexOf("--scopes") + 1];
    const scopesText = scopesFile === undefined ? undefined : readFile(scopesFile);
    if (scopesText === undefined) return { exitCode: 0, stderr: "" };
    const input = JSON.parse(stdin) as HookInput;
    if (typeof input.cwd !== "string" || typeof input.tool_name !== "string") {
      return { exitCode: 0, stderr: "" };
    }
    const scope = scopeFor(JSON.parse(scopesText) as Record<string, BrainGuardScope>, input.cwd);
    if (scope === undefined) return { exitCode: 0, stderr: "" };
    const reason = checkToolCall(scope.vaultRoot, {
      name: input.tool_name,
      input: input.tool_input,
      cwd: input.cwd,
    });
    return reason === null
      ? { exitCode: 0, stderr: "" }
      : { exitCode: 2, stderr: `${brainGuardDenyMessage({ ...scope, reason })}\n` };
  } catch {
    return { exitCode: 0, stderr: "" };
  }
}
