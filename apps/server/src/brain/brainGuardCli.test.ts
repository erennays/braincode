import { describe, expect, it } from "vite-plus/test";

import { runBrainGuardCli } from "./brainGuardCli.ts";

const vault = "/nonexistent-brain-guard/Brain";
const scopes = JSON.stringify({
  [`${vault}/tuxfloe`]: { vaultRoot: vault, codeFolder: "/home/u/Projects/tuxfloe" },
  [vault]: { vaultRoot: vault, codeFolder: null },
});
const read = (file: string) => (file === "/state/scopes.json" ? scopes : undefined);
const hookInput = (cwd: string, tool_name: string, tool_input: unknown) =>
  JSON.stringify({ hook_event_name: "PreToolUse", cwd, tool_name, tool_input });
const argv = ["--scopes", "/state/scopes.json"];

describe("runBrainGuardCli", () => {
  it("blocks a Codex patch that adds code to the vault", () => {
    const result = runBrainGuardCli(
      argv,
      hookInput(vault, "apply_patch", {
        command: "*** Begin Patch\n*** Add File: hello.py\n+print(1)\n*** End Patch",
      }),
      read,
    );
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(`Blocked: writing a file (${vault}/hello.py)`);
    expect(result.stderr).toContain("stop and wait for their answer");
  });

  it("names the code folder of the thread's own scope", () => {
    const result = runBrainGuardCli(
      argv,
      hookInput(`${vault}/tuxfloe`, "Bash", { command: "npm install" }),
      read,
    );
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("Do this in /home/u/Projects/tuxfloe instead");
  });

  it("lets notes, other folders and bad input through", () => {
    expect(
      runBrainGuardCli(
        argv,
        hookInput(vault, "apply_patch", { command: "*** Add File: n.md\n+x" }),
        read,
      ).exitCode,
    ).toBe(0);
    expect(
      runBrainGuardCli(argv, hookInput("/elsewhere", "Bash", { command: "npm install" }), read)
        .exitCode,
    ).toBe(0);
    expect(runBrainGuardCli(argv, "not json", read).exitCode).toBe(0);
    expect(
      runBrainGuardCli(
        ["--scopes", "/missing.json"],
        hookInput(vault, "Bash", { command: "make" }),
        read,
      ).exitCode,
    ).toBe(0);
  });
});
