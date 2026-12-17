import type { BrainGuardScope } from "@t3tools/shared/brainGuard";
import type { SelfInvocation } from "@t3tools/shared/nodeRuntime";
import { selfInvocationArgs } from "@t3tools/shared/nodeRuntime";
import * as Effect from "effect/Effect";

const MATCHER = "^(Bash|apply_patch|exec_command|shell|local_shell|write_file|edit_file)$";
const STATUS_MESSAGE = "Brain guard";

const posixQuote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
const windowsQuote = (value: string) => `"${value.replaceAll('"', '\\"')}"`;

/** One fixed command per install, so Codex's trust in it outlives every session. */
export function codexBrainGuardCommand(
  invocation: SelfInvocation,
  scopesFile: string,
  platform: NodeJS.Platform,
): string {
  const quote = platform === "win32" ? windowsQuote : posixQuote;
  return [
    invocation.command,
    ...selfInvocationArgs(invocation, ["__brain-guard", "--scopes", scopesFile]),
  ]
    .map(quote)
    .join(" ");
}

export function codexBrainGuardLaunchArgs(command: string): ReadonlyArray<string> {
  const hook = `{type="command",command=${JSON.stringify(command)},timeout=5,statusMessage=${JSON.stringify(STATUS_MESSAGE)}}`;
  return [
    "-c",
    "features.hooks=true",
    "-c",
    `hooks.PreToolUse=[{matcher=${JSON.stringify(MATCHER)},hooks=[${hook}]}]`,
  ];
}

/** The scopes file with `cwd`'s entry set, or removed when the thread left the vault. */
export function updateCodexBrainGuardScopes(
  current: string | undefined,
  cwd: string,
  scope: BrainGuardScope | undefined,
): string {
  let scopes: Record<string, BrainGuardScope> = {};
  try {
    const parsed: unknown = JSON.parse(current ?? "{}");
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      scopes = parsed as Record<string, BrainGuardScope>;
    }
  } catch {
    scopes = {};
  }
  const { [cwd]: _previous, ...rest } = scopes;
  return JSON.stringify(scope === undefined ? rest : { ...rest, [cwd]: scope });
}

export const isCodexBrainGuardRun = (statusMessage: string | null | undefined) =>
  statusMessage === STATUS_MESSAGE;

export function codexBrainGuardReason(message: string): string {
  return /Blocked: (.*?)\. (?:Do |Only )/s.exec(message)?.[1] ?? message.trim();
}

interface HooksListResult {
  readonly data: ReadonlyArray<{
    readonly hooks: ReadonlyArray<{
      readonly key: string;
      readonly command?: string;
      readonly currentHash: string;
      readonly trustStatus: string;
    }>;
  }>;
}

/**
 * Codex runs a hook only once the user's config trusts its hash, and it ignores trust given per
 * session. BrainCode writes that one line for its own hook, the way the user would approve it.
 */
export const trustCodexBrainGuardHook = Effect.fn("BrainGuard.trustCodexHook")(function* <E>(
  client: {
    readonly request: (
      method: "hooks/list" | "config/batchWrite",
      params: unknown,
    ) => Effect.Effect<unknown, E>;
  },
  cwd: string,
  command: string,
) {
  const listed = (yield* client.request("hooks/list", { cwds: [cwd] })) as HooksListResult;
  const hook = listed.data
    .flatMap((entry) => entry.hooks)
    .find((entry) => entry.command === command);
  if (hook === undefined) return "missing" as const;
  if (hook.trustStatus === "trusted" || hook.trustStatus === "managed") {
    return "already-trusted" as const;
  }
  yield* client.request("config/batchWrite", {
    reloadUserConfig: true,
    edits: [
      {
        keyPath: "hooks.state",
        mergeStrategy: "upsert",
        value: { [hook.key]: { trusted_hash: hook.currentHash } },
      },
    ],
  });
  return "trusted" as const;
});
