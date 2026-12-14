import * as Effect from "effect/Effect";
import { it as effectIt } from "@effect/vitest";
import { describe, expect, it } from "vite-plus/test";

import {
  codexBrainGuardCommand,
  codexBrainGuardLaunchArgs,
  codexBrainGuardReason,
  trustCodexBrainGuardHook,
  updateCodexBrainGuardScopes,
} from "./codexBrainGuard.ts";

describe("codexBrainGuardCommand", () => {
  it("quotes the self invocation for the shell Codex runs hooks in", () => {
    expect(
      codexBrainGuardCommand(
        { command: "/usr/bin/node", entrypoint: "/opt/brain code/bin.mjs" },
        "/state/it's/scopes.json",
        "linux",
      ),
    ).toBe(
      `'/usr/bin/node' '/opt/brain code/bin.mjs' '__brain-guard' '--scopes' '/state/it'\\''s/scopes.json'`,
    );
    expect(
      codexBrainGuardCommand(
        { command: "C:\\BrainCode\\braincode.exe", entrypoint: undefined },
        "C:\\s.json",
        "win32",
      ),
    ).toBe(`"C:\\BrainCode\\braincode.exe" "__brain-guard" "--scopes" "C:\\s.json"`);
  });
});

describe("codexBrainGuardLaunchArgs", () => {
  it("turns on hooks and adds one PreToolUse hook", () => {
    expect(codexBrainGuardLaunchArgs("'/x' '__brain-guard'")).toEqual([
      "-c",
      "features.hooks=true",
      "-c",
      `hooks.PreToolUse=[{matcher="^(Bash|apply_patch|exec_command|shell|local_shell|write_file|edit_file)$",hooks=[{type="command",command="'/x' '__brain-guard'",timeout=5,statusMessage="Brain guard"}]}]`,
    ]);
  });
});

describe("updateCodexBrainGuardScopes", () => {
  it("sets and clears a thread folder's scope", () => {
    const set = updateCodexBrainGuardScopes(undefined, "/v/t", {
      vaultRoot: "/v",
      codeFolder: null,
    });
    expect(JSON.parse(set)).toEqual({ "/v/t": { vaultRoot: "/v", codeFolder: null } });
    expect(JSON.parse(updateCodexBrainGuardScopes(set, "/v/t", undefined))).toEqual({});
    expect(JSON.parse(updateCodexBrainGuardScopes("broken", "/v/a", undefined))).toEqual({});
  });
});

describe("codexBrainGuardReason", () => {
  it("reads the reason out of the hook's message", () => {
    expect(
      codexBrainGuardReason(
        "BrainCode keeps code and files out of the Brain vault (/v). Blocked: writing a file (/v/a.py). Do not retry inside the vault.",
      ),
    ).toBe("writing a file (/v/a.py)");
    expect(codexBrainGuardReason("something else")).toBe("something else");
  });
});

describe("trustCodexBrainGuardHook", () => {
  const ours = "'/x' '__brain-guard'";
  const fakeClient = (trustStatus: string) => {
    const calls: Array<{ method: string; params: unknown }> = [];
    return {
      calls,
      request: (method: string, params: unknown) =>
        Effect.sync(() => {
          calls.push({ method, params });
          if (method === "hooks/list") {
            return {
              data: [
                {
                  hooks: [
                    {
                      key: "/u/hooks.json:pre_tool_use:0:0",
                      command: "other",
                      currentHash: "sha256:o",
                      trustStatus: "untrusted",
                    },
                    {
                      key: "/<session-flags>/config.toml:pre_tool_use:0:0",
                      command: ours,
                      currentHash: "sha256:h",
                      trustStatus,
                    },
                  ],
                },
              ],
            };
          }
          return { status: "ok" };
        }),
    };
  };

  effectIt.effect("trusts BrainCode's own hook, and only that one", () =>
    Effect.gen(function* () {
      const client = fakeClient("untrusted");
      expect(yield* trustCodexBrainGuardHook(client, "/v", ours)).toBe("trusted");
      expect(client.calls[1]).toEqual({
        method: "config/batchWrite",
        params: {
          reloadUserConfig: true,
          edits: [
            {
              keyPath: "hooks.state",
              mergeStrategy: "upsert",
              value: {
                "/<session-flags>/config.toml:pre_tool_use:0:0": { trusted_hash: "sha256:h" },
              },
            },
          ],
        },
      });
    }),
  );

  effectIt.effect("writes nothing when the hook is already trusted or missing", () =>
    Effect.gen(function* () {
      const trusted = fakeClient("trusted");
      expect(yield* trustCodexBrainGuardHook(trusted, "/v", ours)).toBe("already-trusted");
      expect(trusted.calls.map((call) => call.method)).toEqual(["hooks/list"]);
      const missing = fakeClient("untrusted");
      expect(yield* trustCodexBrainGuardHook(missing, "/v", "'/y'")).toBe("missing");
      expect(missing.calls.map((call) => call.method)).toEqual(["hooks/list"]);
    }),
  );
});
