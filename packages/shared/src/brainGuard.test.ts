// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, describe, expect, it } from "vite-plus/test";

import {
  brainGuardDenyMessage,
  brainGuardFor,
  checkCommand,
  checkPatch,
  checkToolCall,
  isProtectedPath,
} from "./brainGuard.ts";

const base = NodeFS.realpathSync(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "brain-guard-")),
);
const vault = NodePath.join(base, "Brain");
const outside = NodePath.join(base, "Projects");
NodeFS.mkdirSync(NodePath.join(vault, "tuxfloe"), { recursive: true });
NodeFS.mkdirSync(outside, { recursive: true });
const link = NodePath.join(base, "BrainLink");
NodeFS.symlinkSync(vault, link);

afterAll(() => NodeFS.rmSync(base, { recursive: true, force: true }));

describe("isProtectedPath", () => {
  it("blocks code files and allows notes", () => {
    expect(isProtectedPath(vault, `${vault}/app.py`)).toBe(true);
    expect(isProtectedPath(vault, `${vault}/tuxfloe/src/main.ts`)).toBe(true);
    expect(isProtectedPath(vault, `${vault}/notes/a.md`)).toBe(false);
    expect(isProtectedPath(vault, `${vault}/board.canvas`)).toBe(false);
    expect(isProtectedPath(vault, `${vault}/view.base`)).toBe(false);
  });

  it("allows Brain's own setup and Obsidian files", () => {
    expect(isProtectedPath(vault, `${vault}/.obsidian/workspace.json`)).toBe(false);
    expect(isProtectedPath(vault, `${vault}/.claude/skills/x/run.py`)).toBe(false);
    expect(isProtectedPath(vault, `${vault}/.githooks/pre-commit`)).toBe(false);
    expect(isProtectedPath(vault, `${vault}/beyin.py`)).toBe(false);
    expect(isProtectedPath(vault, `${vault}/.gitignore`)).toBe(false);
    expect(isProtectedPath(vault, vault)).toBe(false);
    expect(isProtectedPath(vault, `${vault}/..cache/app.py`)).toBe(true);
  });

  it("allows Brain tool state and editor swap files anywhere in the vault", () => {
    expect(isProtectedPath(vault, `${vault}/850-Companion/.beyin-compact.lock`)).toBe(false);
    expect(isProtectedPath(vault, `${vault}/notes/.a.md.swp`)).toBe(false);
    expect(isProtectedPath(vault, `${vault}/notes/.beyin-cache/x.json`)).toBe(true);
  });

  it("ignores paths outside the vault", () => {
    expect(isProtectedPath(vault, `${outside}/app.py`)).toBe(false);
    expect(isProtectedPath(vault, `${base}/Brain-other/app.py`)).toBe(false);
  });

  it("matches a vault given with a trailing slash or through a symlink", () => {
    expect(isProtectedPath(`${vault}/`, `${vault}/app.py`)).toBe(true);
    expect(isProtectedPath(link, `${vault}/app.py`)).toBe(true);
    expect(isProtectedPath(vault, `${link}/tuxfloe/app.py`)).toBe(true);
    expect(isProtectedPath(vault, `${link}/tuxfloe/n.md`)).toBe(false);
  });
});

describe("checkCommand", () => {
  it("blocks installs, downloads and builds run in the vault", () => {
    expect(checkCommand(vault, `cd ${vault} && npm install`, "/")).toMatch(/package/);
    expect(checkCommand(vault, "pnpm add react", `${vault}/tuxfloe`)).toMatch(/package/);
    expect(checkCommand(vault, "sudo npm i -g x", vault)).toMatch(/package/);
    expect(checkCommand(vault, "npx create-vite app", vault)).toMatch(/scaffold/);
    expect(checkCommand(vault, "python3 -m venv .venv", vault)).toMatch(/virtual/);
    expect(checkCommand(vault, "uv init", vault)).toMatch(/uv/);
    expect(checkCommand(vault, "cargo new x", vault)).toMatch(/cargo/);
    expect(checkCommand(vault, "wget https://x/y.zip", vault)).toMatch(/wget/);
    expect(checkCommand(vault, "curl -L -o y.zip https://x", vault)).toMatch(/curl/);
    expect(checkCommand(vault, "unzip y.zip", vault)).toMatch(/archive/);
    expect(checkCommand(vault, "tar -xzf y.tgz", vault)).toMatch(/archive/);
    expect(checkCommand(vault, "make", vault)).toMatch(/build/);
    expect(checkCommand(vault, "gcc main.c", vault)).toMatch(/build/);
  });

  it("leaves the same commands alone outside the vault", () => {
    expect(checkCommand(vault, "npm install", outside)).toBeNull();
    expect(checkCommand(vault, `cd ${outside} && npm install && make`, vault)).toBeNull();
  });

  it("follows cd, VAR= and export", () => {
    expect(checkCommand(vault, `S=${outside}; cd $S && npm install`, vault)).toBeNull();
    expect(checkCommand(vault, `export D=${vault}; touch $D/a.js`, "/")).toMatch(/a\.js/);
    expect(checkCommand(vault, "touch $UNKNOWN_DIR/a.js", vault)).toBeNull();
  });

  it("keeps the old folder for commands that run even when cd fails", () => {
    expect(checkCommand(vault, "cd /definitely-missing-dir; touch app.py", vault)).toMatch(
      /app\.py/,
    );
    expect(checkCommand(vault, `cd ${outside} || touch app.py`, vault)).toMatch(/app\.py/);
    expect(checkCommand(vault, `cd ${outside} && touch app.py && npm install`, vault)).toBeNull();
  });

  it("reads a variable in the folder its command ran in", () => {
    NodeFS.mkdirSync(NodePath.join(vault, "deep/er"), { recursive: true });
    expect(checkCommand(vault, "cd deep/er; D=../..; printf x >$D/app.py", vault)).toMatch(
      /app\.py/,
    );
    expect(checkCommand(vault, "cd new/er; export D=../..; printf x >$D/app.py", vault)).toMatch(
      /app\.py/,
    );
  });

  it("keeps the old folder when a cd may not have run or worked", () => {
    const locked = NodePath.join(outside, "locked");
    NodeFS.mkdirSync(locked, { recursive: true, mode: 0o000 });
    // Root, and any user on Windows, can enter a folder without permissions.
    let lockable = false;
    try {
      NodeFS.accessSync(locked, NodeFS.constants.X_OK);
    } catch {
      lockable = true;
    }
    for (const script of [
      'cd "$BG_REVIEW_UNSET"; printf x >app.py',
      ...(lockable ? [`cd ${locked}; printf x >app.py`] : []),
      `cd ${outside} < /missing; printf x >app.py`,
      `cd ${outside} > /missing/log; printf x >app.py`,
      `echo $(true; cd ${outside}; true); printf x >app.py`,
      `echo \`true; cd ${outside}; true\`; printf x >app.py`,
      `echo "$(echo "a; cd ${outside}; b")"; printf x >app.py`,
      `env cd ${outside}; printf x >app.py`,
      `false && D=${outside}; cd "$D"; printf x >app.py`,
      `D=${outside} | cat; cd "$D"; printf x >app.py`,
      `false && export D=${outside}; cd "$D"; printf x >app.py`,
      `D=${outside}; D=$BG_REVIEW_UNSET; cd "$D"; printf x >app.py`,
      `D=${outside}; D=$(git config x); cd "$D"; printf x >app.py`,
      `D=${vault}; false && D=${outside}; cd ${outside}; printf x >$D/app.py`,
      `D=${vault}; D=$(pwd); printf x >$D/app.py`,
      `D=${outside}; D=$(pwd); cd ${outside}; printf x >"$D/app.py"`,
      `D=${vault}; D=$(git config x); printf x >$D/app.py`,
      `D=${vault} && D=$(git config x) && printf x >$D/app.py`,
      "printf x >$(pwd)/app.py",
      `export [=x; printf x >app.py`,
      `cd . || cd ${outside}; printf x >app.py`,
      `false && cd ${outside}; printf x >app.py`,
      `cd ${outside} | cat; printf x >app.py`,
      `cd ${outside} & printf x >app.py`,
      `if false\nthen\ncd ${outside}\nfi\nprintf x >app.py`,
    ]) {
      expect(
        checkToolCall(vault, { name: "Bash", input: { command: script }, cwd: vault }),
        script,
      ).toMatch(/app\.py/);
    }
    NodeFS.chmodSync(locked, 0o700);
    for (const script of [
      `cd ${outside}; printf x >app.py`,
      `cd ${outside} 2>/dev/null; printf x >app.py`,
      `cd ${outside}; V=$(git rev-parse HEAD); echo "$(date) (now)"; printf x >app.py`,
      `true && D=${outside} && cd $D && printf x >app.py`,
      `if true; then A=/a; B=/b; C=/c; D=/d; E=/e; F=/f; G=/g; H=/h; fi; echo $A`,
    ]) {
      expect(checkCommand(vault, script, vault), script).toBeNull();
    }
  });

  it("refuses a command with more folder changes than it can follow", () => {
    const hops = Array.from({ length: 14 }, (_, index) => `cd hop${index}`).join("; ");
    expect(checkCommand(vault, `${hops}; true`, vault)).toMatch(/folder changes/);
    const visits = Array.from({ length: 30 }, () => "cd tuxfloe; ls; cd ..").join("; ");
    expect(checkCommand(vault, visits, vault)).toBeNull();
  });

  it("checks write targets", () => {
    expect(checkCommand(vault, "echo x > a.json", vault)).toMatch(/a\.json/);
    expect(checkCommand(vault, `echo x >> ${vault}/b.py`, "/")).toMatch(/b\.py/);
    expect(checkCommand(vault, "echo x | tee c.js", vault)).toMatch(/c\.js/);
    expect(checkCommand(vault, `cp ${outside}/d.py ${vault}/tuxfloe`, "/")).toMatch(/d\.py/);
    expect(checkCommand(vault, `curl -o ${vault}/e.bin https://x`, "/")).toMatch(/e\.bin/);
    expect(checkCommand(vault, "echo hi > n.md", vault)).toBeNull();
    expect(checkCommand(vault, "ls 2>/dev/null > /dev/null", vault)).toBeNull();
    expect(checkCommand(vault, "printf x>app.py", vault)).toMatch(/app\.py/);
    expect(checkCommand(vault, "printf x>>app.py", vault)).toMatch(/app\.py/);
    expect(checkCommand(vault, "printf '%s' 'x>app.py'", vault)).toBeNull();
    expect(checkCommand(vault, "ls 2>/dev/null", vault)).toBeNull();
    expect(checkCommand(vault, "curl -sLo output.bin https://example.com/file", vault)).toMatch(
      /curl/,
    );
    expect(checkCommand(vault, `curl -sLo ${vault}/f.bin https://x`, "/")).toMatch(/f\.bin/);
  });

  it("checks git clone targets", () => {
    expect(checkCommand(vault, "git clone https://x/y.git", vault)).toMatch(/clone/);
    expect(checkCommand(vault, `git clone https://x/y.git ${outside}/y`, vault)).toBeNull();
    expect(checkCommand(vault, `git clone https://x/y.git ${vault}/y`, "/")).toMatch(/clone/);
  });

  it("reads heredoc bodies as text but checks the redirect target", () => {
    expect(checkCommand(vault, "cat > n.md <<EOF\nnpm install\nmake\nEOF", vault)).toBeNull();
    expect(checkCommand(vault, "cat > a.py <<'EOF'\nprint(1)\nEOF", vault)).toMatch(/a\.py/);
  });

  it("lets Brain's own git and beyin work pass", () => {
    expect(
      checkCommand(vault, `cd ${vault} && git add -A && git commit -m x && git push`, "/"),
    ).toBeNull();
    expect(checkCommand(vault, "git pull --rebase", vault)).toBeNull();
    expect(checkCommand(vault, "python3 beyin.py receipt --json", vault)).toBeNull();
    expect(checkCommand(vault, "rg -n foo . | head", vault)).toBeNull();
  });
});

describe("checkPatch", () => {
  it("reads Codex apply_patch paths", () => {
    expect(
      checkPatch(vault, "*** Begin Patch\n*** Add File: hello.py\n+print(1)\n*** End Patch", vault),
    ).toMatch(/hello\.py/);
    expect(
      checkPatch(
        vault,
        "*** Begin Patch\n*** Update File: notes/a.md\n@@\n-a\n+b\n*** End Patch",
        vault,
      ),
    ).toBeNull();
    expect(
      checkPatch(vault, `*** Begin Patch\n*** Add File: ${outside}/x.py\n+1\n*** End Patch`, vault),
    ).toBeNull();
  });
});

describe("checkToolCall", () => {
  it("checks file tools of every agent", () => {
    expect(
      checkToolCall(vault, { name: "Write", input: { file_path: `${vault}/a.py` }, cwd: vault }),
    ).toMatch(/a\.py/);
    expect(
      checkToolCall(vault, { name: "Edit", input: { file_path: `${vault}/n.md` }, cwd: vault }),
    ).toBeNull();
    expect(
      checkToolCall(vault, {
        name: "write_to_file",
        input: { TargetFile: `${vault}/b.js` },
        cwd: "/",
      }),
    ).toMatch(/b\.js/);
    expect(
      checkToolCall(vault, {
        name: "NotebookEdit",
        input: { notebook_path: "c.ipynb" },
        cwd: vault,
      }),
    ).toMatch(/c\.ipynb/);
  });

  it("checks shell and patch tools", () => {
    expect(
      checkToolCall(vault, { name: "Bash", input: { command: "npm install" }, cwd: vault }),
    ).toMatch(/package/);
    expect(
      checkToolCall(vault, {
        name: "run_command",
        input: { CommandLine: "npm install", Cwd: outside },
        cwd: vault,
      }),
    ).toBeNull();
    expect(
      checkToolCall(vault, {
        name: "exec_command",
        input: { cmd: ["bash", "-lc", "make"] },
        cwd: vault,
      }),
    ).toMatch(/build/);
    expect(
      checkToolCall(vault, {
        name: "apply_patch",
        input: { command: "*** Add File: x.go\n+package x" },
        cwd: vault,
      }),
    ).toMatch(/x\.go/);
  });

  it("ignores read tools and never throws", () => {
    expect(
      checkToolCall(vault, { name: "Read", input: { file_path: `${vault}/a.py` }, cwd: vault }),
    ).toBeNull();
    expect(
      checkToolCall(vault, {
        name: "view_file",
        input: { AbsolutePath: `${vault}/a.py` },
        cwd: vault,
      }),
    ).toBeNull();
    expect(checkToolCall(vault, { name: "Write", input: null, cwd: vault })).toBeNull();
    expect(
      checkToolCall(vault, { name: "Bash", input: { command: "echo 'unterminated" }, cwd: vault }),
    ).toBeNull();
  });
});

describe("brainGuardDenyMessage", () => {
  it("sends the agent to the code folder when there is one", () => {
    expect(
      brainGuardDenyMessage({
        vaultRoot: vault,
        reason: "writing a file (x.py)",
        codeFolder: `${outside}/t`,
      }),
    ).toBe(
      `BrainCode keeps code and files out of the Brain vault (${vault}). Blocked: writing a file (x.py). Do this in ${outside}/t instead; the chat stays in Brain. Only notes (.md) go in the vault.`,
    );
  });

  it("tells the agent to wait while the user picks a folder", () => {
    expect(brainGuardDenyMessage({ vaultRoot: vault, reason: "r", codeFolder: null })).toBe(
      `BrainCode keeps code and files out of the Brain vault (${vault}). Blocked: r. Do not retry inside the vault. BrainCode is asking the user to choose a project folder for code; stop and wait for their answer.`,
    );
  });
});

describe("brainGuardFor", () => {
  it("guards a thread working inside the vault and picks the first code folder outside it", () => {
    expect(
      brainGuardFor({
        cwd: `${vault}/tuxfloe`,
        vaultSetting: vault,
        folderPaths: [`${vault}/tuxfloe/notes`, `${outside}/tuxfloe`, `${outside}/other`],
      }),
    ).toEqual({ vaultRoot: vault, codeFolder: `${outside}/tuxfloe` });
    expect(brainGuardFor({ cwd: vault, vaultSetting: vault, folderPaths: [] })).toEqual({
      vaultRoot: vault,
      codeFolder: null,
    });
  });

  it("matches a vault setting with a trailing slash or a symlink", () => {
    expect(
      brainGuardFor({ cwd: `${vault}/tuxfloe`, vaultSetting: `${vault}/`, folderPaths: [] })
        ?.vaultRoot,
    ).toBe(vault);
    expect(
      brainGuardFor({ cwd: `${vault}/tuxfloe`, vaultSetting: link, folderPaths: [] })?.vaultRoot,
    ).toBe(vault);
  });

  it("stays off outside the vault or without a vault setting", () => {
    expect(brainGuardFor({ cwd: outside, vaultSetting: vault, folderPaths: [] })).toBeUndefined();
    expect(
      brainGuardFor({ cwd: `${vault}/tuxfloe`, vaultSetting: "", folderPaths: [] }),
    ).toBeUndefined();
    expect(
      brainGuardFor({ cwd: `${vault}/tuxfloe`, vaultSetting: "   ", folderPaths: [] }),
    ).toBeUndefined();
  });
});
