import { describe, expect, it } from "vite-plus/test";

import { makeClaudeBrainGuardHook } from "./claudeBrainGuardHook.ts";

const vault = "/nonexistent-brain-guard/Brain";
const hookInput = (tool_name: string, tool_input: unknown) =>
  ({
    hook_event_name: "PreToolUse",
    session_id: "s",
    transcript_path: "",
    cwd: vault,
    tool_name,
    tool_input,
    tool_use_id: "t",
  }) as never;
const options = { signal: new AbortController().signal };

describe("makeClaudeBrainGuardHook", () => {
  it("denies a code write into the vault and reports it once", async () => {
    const blocked: Array<string> = [];
    const hook = makeClaudeBrainGuardHook(
      { vaultRoot: vault, codeFolder: null },
      async (reason) => {
        blocked.push(reason);
      },
    );
    const result = await hook(hookInput("Write", { file_path: `${vault}/a.py` }), "t", options);
    expect(result).toMatchObject({
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny" },
    });
    expect(JSON.stringify(result)).toContain("Blocked: writing a file");
    expect(blocked).toEqual([`writing a file (${vault}/a.py)`]);
  });

  it("names the code folder when there is one", async () => {
    const hook = makeClaudeBrainGuardHook(
      { vaultRoot: vault, codeFolder: "/home/u/Projects/x" },
      async () => {},
    );
    const result = await hook(hookInput("Bash", { command: "npm install" }), "t", options);
    expect(JSON.stringify(result)).toContain("Do this in /home/u/Projects/x instead");
  });

  it("lets notes and reads through", async () => {
    const blocked: Array<string> = [];
    const hook = makeClaudeBrainGuardHook(
      { vaultRoot: vault, codeFolder: null },
      async (reason) => {
        blocked.push(reason);
      },
    );
    expect(await hook(hookInput("Write", { file_path: `${vault}/n.md` }), "t", options)).toEqual(
      {},
    );
    expect(await hook(hookInput("Read", { file_path: `${vault}/a.py` }), "t", options)).toEqual({});
    expect(blocked).toEqual([]);
  });
});
