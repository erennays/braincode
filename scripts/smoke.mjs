import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { get, request as httpRequest } from "node:http";
import { createInterface } from "node:readline";
import test from "node:test";

test("the built host serves the UI and rejects unknown hosts and paths", { timeout: 15000 }, async t => {
  const { resolve } = await import("node:path");
  const executable = process.platform === "win32" ? "braincode.exe" : "braincode";
  const host = spawn("./target/debug/" + executable, {
    env: { ...process.env, BRAINCODE_PORT: "0", BRAINCODE_DATA_DIR: resolve("target/host-test") },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => host.kill());
  const lines = createInterface({ input: host.stdout });
  const [line] = await once(lines, "line");
  const url = line.match(/http:\/\/127\.0\.0\.1:\d+$/)?.[0];
  assert.ok(url, line);
  const info = await (await fetch(url + "/api/host")).json();
  assert.equal(info.platform, process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : process.platform);
  assert.ok(info.version && info.architecture);
  const html = await (await fetch(url)).text();
  for (const asset of ["/app.js", "/app.css"]) {
    assert.ok(html.includes(asset));
    assert.equal((await fetch(url + asset)).status, 200);
  }
  const chunks = new Set((await (await fetch(url + "/app.js")).text()).match(/(?<=\.\/)\w+\.js\b/g));
  assert.ok(chunks.size >= 4);
  for (const chunk of chunks) assert.equal((await fetch(url + "/" + chunk)).status, 200, chunk);
  assert.equal((await fetch(url + "/Cargo.toml")).status, 404);
  const [blocked] = await once(get(url, { headers: { Host: "external.invalid" } }), "response");
  blocked.resume();
  assert.equal(blocked.statusCode, 403);
});

test("workspace separates shared folders, detects stale writes and survives a restart", { timeout: 20000 }, async t => {
  const { mkdtemp, rename, stat } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const data = await mkdtemp(resolve("target/workspace-test-"));
  const executable = process.platform === "win32" ? "braincode.exe" : "braincode";
  async function start() {
    const host = spawn("./target/debug/" + executable, {
      env: { ...process.env, BRAINCODE_PORT: "0", BRAINCODE_DATA_DIR: data },
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => { if (host.exitCode === null && !host.killed) host.kill(); });
    const [line] = await once(createInterface({ input: host.stdout }), "line");
    return { host, url: line.split(" ").at(-1) };
  }
  let { host, url } = await start();
  const post = (payload, origin = url, route = "/api/workspace") => fetch(url + route, {
    method: "POST", body: JSON.stringify(payload),
    headers: { origin, "content-type": "application/json", "x-braincode-client": "web" },
  });
  let current = {};
  async function apply(action, overrides = {}, expected = 200) {
    const { project, chat, revision } = current;
    const response = await post({ project, chat, revision, action, ...overrides });
    const next = await response.json();
    assert.equal(response.status, expected, JSON.stringify(next));
    if (expected === 200) current = next;
    return next;
  }
  assert.equal((await post({}, "https://unrelated.invalid")).status, 403);
  await apply({ type: "load" });
  assert.equal(current.projects.length, 0);
  await apply({ type: "root", folder: data });
  const add = { type: "add", name: "Workspace", folder: null, shared: false };
  await apply(add);
  const folder = current.projects[0].folder;
  const { writeFile, mkdir, symlink } = await import("node:fs/promises");
  const files = (path, options = {}) => post({ project: current.project, folder, path, hidden: false, ...options }, url, "/api/files");
  const inspect = payload => post({ project: current.project, folder, ...payload }, url, "/api/git");
  assert.equal((await inspect({})).status, 400);
  assert.equal((await inspect({ folder: process.cwd() })).status, 409);
  await mkdir(resolve(folder, "src"));
  await writeFile(resolve(folder, "src/demo.ts"), "export const x = 1;\n// Example text");
  await writeFile(resolve(folder, ".hidden"), "Hidden");
  await writeFile(resolve(folder, "binary.bin"), Buffer.from([0, 1, 2]));
  await writeFile(resolve(folder, "large.txt"), Buffer.alloc(256 * 1024 + 1, "a"));
  const root = await (await files("")).json();
  assert.equal(root.entries[0].path, "src");
  assert.equal(root.entries.some(entry => entry.path === ".hidden"), false);
  assert.ok((await (await files("", { hidden: true })).json()).entries.some(entry => entry.path === ".hidden"));
  assert.equal((await files("../workspace.sqlite3")).status, 400);
  assert.equal((await files("src/demo.ts", { folder: data })).status, 409);
  assert.equal((await (await files("src/demo.ts")).json()).kind, "text");
  assert.equal((await (await files("binary.bin")).json()).kind, "binary");
  assert.equal((await (await files("large.txt")).json()).kind, "large");
  const matches = await (await files("", { query: "EXAMPLE" })).json();
  assert.deepEqual(matches.entries, [{ path: "src/demo.ts", directory: false, line: 2 }]);
  if (process.platform !== "win32") {
    await symlink(data, resolve(folder, "outside"));
    assert.equal((await files("outside/workspace.sqlite3")).status, 400);
  }
  const listing = await (await post(data, url, "/api/folders")).json();
  assert.ok(listing.children.includes("Workspace"));
  await apply({ type: "newChat", title: "First" });
  const original = { chat: current.chat, project: current.project };
  await apply({ type: "message", body: "Merhaba!" });
  const search = async query => (await post({ query, language: "tr" }, url, "/api/search")).json();
  const found = await search("HABA");
  assert.deepEqual(found.hits[0], {
    ...original, id: current.messages[0].id, before: "Mer", matched: "haba", after: "!", start: 3,
  });
  assert.equal((await post({ query: "a", language: "en" }, "https://unrelated.invalid", "/api/search")).status, 403);
  assert.equal(await apply({ ...add, folder }, {}, 409), "duplicate");
  assert.equal(await apply({ type: "removeProject" }, { revision: 0 }, 409), "stale");
  await apply({ ...add, folder, shared: true });
  assert.notEqual(current.project, original.project);
  const group = current.project;
  await apply({ type: "pinChat", value: true }, original);
  await apply({ type: "completionException", value: true }, original);
  await apply({ type: "moveChat", destination: group, keep: true }, original);
  assert.equal(current.project, group);
  assert.equal(current.chat, original.chat);
  assert.equal(current.messages[0].body, "Merhaba!");
  await apply({ type: "moveChat", destination: original.project, keep: false });
  await apply({ type: "load" }, { project: group, chat: null });
  await apply({ type: "newChat", title: "Second" });
  assert.deepEqual(current.messages, []);
  await apply({ type: "message", body: "Wrong project" }, { chat: original.chat }, 409);
  await apply({ type: "removeProject" });
  assert.ok((await stat(folder)).isDirectory());
  await apply({ ...add, name: "Other" });
  const other = current.project;
  await rename(folder, folder + "-offline");
  const move = { type: "moveChat", destination: other, keep: false, bulk: true };
  assert.equal(await apply(move, original, 400), "folder");
  await rename(folder + "-offline", folder);
  await apply(move, original);
  assert.equal(current.messages[0].body, "Merhaba!");
  await apply({ type: "moveChat", destination: original.project, keep: false });
  await apply({ type: "moveChat", destination: other, keep: true }, original);
  assert.equal(current.chats.find(c => c.id === original.chat).folder, folder);
  await apply({ type: "moveChat", destination: original.project, keep: false });
  await apply({ type: "moveChat", destination: other, keep: false });
  assert.ok(!current.chats.find(c => c.id === original.chat).folder);
  await apply({ type: "moveChat", destination: original.project, keep: false });
  await apply({ type: "removeProject" }, { project: other, chat: null });
  const exited = once(host, "exit");
  host.kill();
  await exited;
  ({ host, url } = await start());
  await apply({ type: "load" }, original);
  assert.deepEqual(current.messages.map(m => m.body), ["Merhaba!"]);
  assert.ok(current.chats[0].pinned && current.chats[0].exempt);
  await apply({ type: "pinChat", value: false });
  assert.ok(!current.chats[0].pinned && current.chats[0].exempt);
  await apply({ type: "completionException", value: false });
  assert.equal(current.chats[0].exempt, false);
  await apply({ type: "rename", title: "Saved" });
  await apply({ type: "archiveChat", value: true });
  assert.deepEqual((await search("haba")).hits, []);
  await apply({ type: "message", body: "Blocked" }, original, 409);
  await apply({ type: "archiveChat", value: false }, original);
  assert.equal(current.chats[0].title, "Saved");
  await apply({ type: "archiveProject", value: true });
  assert.equal(current.project, null);
  assert.deepEqual((await search("haba")).hits, []);
  await apply({ type: "archiveProject", value: false }, original);
  assert.equal((await search("haba")).hits.length, 1);
  const moved = resolve(data, "relocated");
  await rename(folder, moved);
  await apply({ type: "load" });
  assert.equal(current.available, false);
  assert.equal(await apply({ type: "message", body: "Blocked" }, {}, 400), "folder");
  await apply({ type: "edit", name: "Relocated", folder: moved, shared: false });
  assert.equal(current.available, true);
  assert.deepEqual(current.messages.map(m => m.body), ["Merhaba!"]);
  await apply({ type: "pin", value: true });
  assert.equal(current.projects[0].pinned, true);
  await apply({ type: "removeChat" });
  assert.equal(current.chats.length, 0);
  await apply({ ...add, folder: resolve(data, "missing") }, {}, 400);
  const { existsSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  if (!existsSync(".git") || spawnSync("git", ["--version"]).status !== 0) return;
  await apply({ ...add, name: "Source", folder: process.cwd() });
  const source = current.projects.find(p => p.id === current.project).folder;
  const read = payload => inspect({ folder: source, ...payload });
  const summary = await (await read({})).json();
  assert.ok(summary.branch && summary.history.length <= 100);
  assert.equal((await read({ revision: "--help" })).status, 400);
  assert.equal((await read({ path: "../outside" })).status, 400);
  assert.equal((await read({ path: ".git/config" })).status, 400);
  if (!summary.history.length) return;
  const revision = summary.history[0].id;
  const changes = await (await read({ revision })).json();
  if (changes.changes.length) {
    const path = changes.changes[0].path;
    const response = await read({ revision, path });
    if (response.status === 413) assert.equal(await response.json(), "gitLimit");
    else assert.match((await response.json()).patch, /^diff --git /);
  }
});

async function agentHost(t, env) {
  const { mkdtemp } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const data = await mkdtemp(resolve("target/agent-test-"));
  const executable = process.platform === "win32" ? "braincode.exe" : "braincode";
  const host = spawn("./target/debug/" + executable, {
    env: { ...process.env, BRAINCODE_PORT: "0", BRAINCODE_DATA_DIR: data,
      ...env },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => host.kill());
  const [line] = await once(createInterface({ input: host.stdout }), "line");
  const origin = line.split(" ").at(-1);
  let selection = {};
  async function call(endpoint, input, status = 200) {
    const res = await fetch(origin + "/api/" + endpoint, {
      method: "POST", headers: { origin, "content-type": "application/json", "x-braincode-client": "web" },
      body: JSON.stringify({ ...selection, ...input }),
    });
    const value = await res.json();
    assert.equal(res.status, status, JSON.stringify(value));
    return value;
  }
  async function work(action = { type: "load" }, selected = {}) {
    const { project, chat, revision, messages } = await call("workspace", { action, ...selected });
    selection = { project, chat, revision };
    return messages;
  }
  const agent = (type, args, status) => call("agent", { type, ...args }, status);
  async function settle() {
    for (;;) {
      const state = await agent("status");
      if (!["running", "connecting"].includes(state.phase)) return state;
      await delay(25);
    }
  }
  const approval = async () => {
    for (;;) {
      const { approvals, phase } = await agent("status");
      assert.equal(phase, "running");
      if (approvals.length) return approvals[0];
      await delay(25);
    }
  };
  return { origin, data, work, agent, settle, approval, call, stop: () => host.kill(), crash: async () => {
    const exited = once(host, "exit");
    host.kill("SIGKILL");
    await exited;
  } };
}

test("ACP sessions restrict requests, preserve replies and never replay a submission", { timeout: 20000 }, async t => {
  const { setTimeout: delay } = await import("node:timers/promises");
  const { resolve } = await import("node:path");
  const {work, agent, settle, call} = await agentHost(t, {
    BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs")])
  });
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Agent" });
  assert.equal((await agent("status")).phase, "offline");
  await agent("connect");
  assert.equal((await settle()).models.current, "small");
  assert.deepEqual((await agent("status")).commands, [{ name: "inspect", description: "Inspect a change" }]);
  await agent("prompt", { model: "bogus", body: "No" }, 400);
  await agent("prompt", { plan: true, body: "Plan", access: "read" }, 400);
  const first = { body: "Hello", model: "large" };
  await agent("prompt", first);
  assert.equal((await settle()).models.current, "large");
  assert.deepEqual((await agent("status")).context, { used: 450, size: 2048 });
  await agent("prompt", first, 409);
  const history = await work();
  assert.deepEqual(history.map(m => m.body), ["Hello", "Turn 1 (large) ✓"]);
  assert.equal(history[1].status, "complete");
  assert.equal(history[1].model, "large");
  await agent("prompt", { body: "wait" });
  while (!(await work()).at(-1).body) await delay(25);
  await agent("fresh", {}, 409);
  await call("workspace", { action: { type: "archiveProject", value: true } }, 409);
  await agent("cancel");
  assert.equal((await settle()).phase, "offline");
  const partial = (await work()).at(-1);
  assert.equal(partial.status, "cancelled");
  assert.equal(partial.body, "Turn 2 (large) ");
  await agent("connect");
  assert.equal((await settle()).phase, "ready");
  await agent("prompt", { body: "exit" });
  assert.equal((await settle()).error, "disconnected");
  assert.equal((await work()).at(-1).status, "disconnected");
  await agent("disconnect");
});

test("a terminal keeps project-scoped output across viewer changes", { timeout: 45000 }, async t => {
  const { mkdtemp } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const data = await mkdtemp(resolve("target/terminal-test-"));
  const windows = process.platform === "win32";
  const host = spawn("./target/debug/" + (windows ? "braincode.exe" : "braincode"), {
    env: { ...process.env, HOME: data, BRAINCODE_DATA_DIR: data, BRAINCODE_PORT: "0" },
    stdio: ["ignore", "pipe", "inherit"],
  });
  t.after(() => host.kill());
  const [line] = await once(createInterface({ input: host.stdout }), "line");
  const origin = line.split(" ").at(-1);
  let revision;
  async function call(path, project, action, status = 200) {
    const response = await fetch(origin + "/api/" + path, {
      method: "POST", headers: { origin, "content-type": "application/json", "x-braincode-client": "web" },
      body: JSON.stringify({ project, revision, action }),
    });
    const value = await response.json();
    assert.equal(response.status, status, JSON.stringify(value).slice(0, 250));
    if (value?.revision !== undefined) revision = value.revision;
    return value;
  }
  await call("workspace", null, { type: "load" });
  const add = name => call("workspace", null, { type: "add", name, folder: null, shared: false });
  const { project, projects } = await add("TerminalFixture");
  const other = await add("Other");
  const terminal = (action, status) => call("terminal", project, action, status);
  const { shells } = await terminal({ type: "list" });
  const shell = windows ? "cmd" : "sh";
  assert.ok(shells.includes(shell));
  const open = { type: "open", shell, folder: projects[0].folder };
  await terminal({ ...open, shell: "unlisted" }, 400);
  await terminal({ ...open, folder: data }, 400);
  const { id } = await terminal(open);
  assert.equal((await terminal({ type: "list" })).tabs[0].id, id);
  const read = { type: "read", id, cursor: 0 };
  await call("terminal", other.project, read, 409);
  await call("workspace", project, { type: "archiveProject", value: true }, 409);
  await terminal({ type: "resize", id, rows: 0, cols: 98 }, 400);
  await terminal({ type: "resize", id, rows: 26, cols: 98 });
  await terminal({ type: "write", id, data: windows ? "echo %CD%\r" : "pwd\r" });
  let page;
  for (let n = 0; n < 100; n++) {
    page = await terminal(read);
    if (Buffer.from(page.bytes).toString().includes("TerminalFixture")) break;
    await delay(60);
  }
  assert.match(Buffer.from(page.bytes).toString(), /TerminalFixture/);
  assert.ok((await terminal(read)).cursor >= page.cursor);
  if (process.platform === "linux") {
    const unrelated = (await import("node:net")).createServer();
    unrelated.listen(0, "127.0.0.1");
    await once(unrelated, "listening");
    t.after(() => unrelated.close());
    const program = 'const s=require("node:net").createServer();s.listen(0,"127.0.0.1",()=>console.log("PORT="+s.address().port))';
    await terminal({ type:"write", id, data: `node -e '${program}'\r` });
    let port;
    for (let n = 0; n < 100 && !port; n++) {
      port = Buffer.from((await terminal(read)).bytes).toString().match(/PORT=(\d+)/)?.[1];
      if (!port) await delay(30);
    }
    assert.ok(port);
    const servers = await call("servers", project);
    assert.equal(servers[unrelated.address().port], undefined);
    assert.deepEqual(servers, { [port]: "terminal" });
    assert.deepEqual(await call("servers", other.project), {});
  }
  await terminal({ type: "clear", id });
  assert.equal((await terminal({ ...read, cursor: page.cursor })).reset, true);
  await terminal({ type: "close", id });
  await terminal(read, 409);
  assert.deepEqual((await terminal({ type: "list" })).tabs, []);

  const save = (command, status, more) => call("workspace", project, { type: "saveCommand", id: null, name: "Test", icon: "test", command, ...more }, status);
  await save("echo one\necho two", 400);
  await save("echo", 400, { icon: "../x" });
  const { actions: [action] } = await save("echo Ready");
  assert.deepEqual(action, { id: action.id, name: "Test", icon: "test", command: "echo Ready" });
  const run = { type: "run", id: action.id, folder: projects[0].folder };
  await call("terminal", other.project, { ...run, folder: projects.find(item => item.id === other.project)?.folder ?? other.projects[0].folder }, 409);
  await terminal({ ...run, folder: data }, 400);
  const shown = async (id, text) => {
    let output;
    // PowerShell can need several seconds to start on a busy Windows runner.
    for (let n = 0; n < (windows ? 200 : 100); n++) {
      output = Buffer.from((await terminal({ type: "read", id, cursor: 0 })).bytes).toString();
      if (output.split(text).length > 2) return;
      await delay(60);
    }
    assert.fail(text + " not shown twice in " + JSON.stringify(output));
  };
  const first = await terminal(run);
  assert.equal(first.name, "Test");
  await terminal({ type: "resize", id: first.id, rows: 24, cols: 90 });
  await shown(first.id, "Ready");
  if (!windows) {
    let again;
    // The shell takes the terminal back a moment after the command ends.
    for (let n = 0; n < 20 && again?.id !== first.id; n++) {
      if (again) await terminal({ type: "close", id: again.id });
      await delay(50);
      again = await terminal(run);
    }
    assert.equal(again.id, first.id);
    await call("workspace", project, { type: "saveCommand", id: action.id, name: "Wait", icon: "play", command: "sleep 20" });
    await delay(200);
    const busy = await terminal(run);
    await delay(300);
    assert.notEqual((await terminal(run)).id, busy.id);
  }
  for (const tab of (await terminal({ type: "list" })).tabs) await terminal({ type: "close", id: tab.id });
  assert.deepEqual((await call("workspace", project, { type: "removeCommand", id: action.id })).actions, []);
  await terminal(run, 409);
});

test("one device can redeem a link, persist a session and lose access on revocation", { timeout: 15000 }, async t => {
  const { mkdtemp } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const data = await mkdtemp(resolve("target/device-test-"));
  const executable = process.platform === "win32" ? "braincode.exe" : "braincode";
  async function start() {
    const host = spawn("./target/debug/" + executable, {
      env: { ...process.env, BRAINCODE_PORT: "0", BRAINCODE_DATA_DIR: data },
      stdio: ["ignore", "pipe", "inherit"],
    });
    t.after(() => { if (host.exitCode === null && !host.killed) host.kill(); });
    const [line] = await once(createInterface({ input: host.stdout }), "line");
    return { host, url: line.split(" ").at(-1) };
  }
  let { host, url } = await start();
  let reader = (await fetch(url + "/pair")).url.replace(/\/pair$/, "");
  assert.match(reader, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(reader, url);
  const request = (path, body, cookie = "", origin, base = path === "devices" ? url : reader) => fetch(base + "/api/" + path, {
    method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", "X-BrainCode-Client": "web", origin: origin ?? base, cookie },
  });
  const manage = async body => (await request("devices", body)).json();
  assert.equal((await fetch(url + "/pair")).headers.get("referrer-policy"), "no-referrer");
  assert.equal((await fetch(reader + "/Syntax.js")).status, 200);
  assert.equal((await request("devices", { type: "invite", name: " " })).status, 400);
  const first = await manage({ type: "invite", name: "First" });
  const id = first.grants[0].id;
  assert.equal(first.grants[0].pending, true);
  await manage({ type: "revoke", id });
  assert.equal((await request("pair", { invitation: first.invitation })).status, 401);
  const { invitation, grants } = await manage({ type: "invite", name: "Second" });
  assert.equal((await request("pair", { invitation }, "", "https://outside.invalid")).status, 403);
  const attempts = await Promise.all([request("pair", { invitation }), request("pair", { invitation })]);
  assert.deepEqual(attempts.map(response => response.status).sort(), [200, 401]);
  const successful = attempts.find(response => response.ok);
  const device = await successful.json();
  assert.equal(device, grants[0].id);
  const header = successful.headers.get("set-cookie");
  assert.ok(header.includes("HttpOnly") && header.includes("Secure") && header.includes("SameSite=Strict"));
  assert.ok(header.includes("Path=/api/device/" + device));
  const session = header.split(";")[0];
  const status = cookie => request("device/" + device, { type: "status" }, cookie);
  assert.equal((await status("")).status, 401);
  assert.equal((await status("braincode_device=" + invitation)).status, 401);
  assert.equal(await (await status(session)).json(), "Second");
  assert.equal((await request("device/" + device, { type: "invite" }, session)).status, 422);
  assert.equal((await request("device/" + device, { type: "view", project: 1 }, session)).status, 403);
  for (const route of ["devices", "terminal", "files", "git", "github", "github/origin", "github/list", "github/detail", "github/changes", "github/action", "github/source", "github/create", "workspace", "agent", "draft", "shelf", "checkpoint", "search", "folders"]) {
    assert.equal((await request(route, { type: "list" }, session, reader, reader)).status, 404);
  }
  assert.equal((await request("devices", { type: "list" }, session, reader, url)).status, 403);
  const exited = once(host, "exit");
  host.kill();
  await exited;
  ({ host, url } = await start());
  reader = (await fetch(url + "/pair")).url.replace(/\/pair$/, "");
  assert.equal(await (await status(session)).json(), "Second");
  const inventory = await manage({ type: "list" });
  assert.equal(inventory.invitation, null);
  assert.equal(inventory.grants[0].pending, false);
  assert.deepEqual((await manage({ type: "revoke", id: device })).grants, []);
  assert.equal((await status(session)).status, 401);
  assert.equal((await request("pair", { invitation })).status, 401);
  const grant = await manage({ type: "invite", name: "Reader", readable: true });
  assert.equal(new URL(reader).port, String(grant.port));
  const paired = await request("pair", { invitation: grant.invitation });
  const credential = paired.headers.get("set-cookie").split(";")[0];
  assert.equal((await request("servers", {project:1}, credential)).status, 404);
  const endpoint = "device/" + await paired.json();
  const read = query => request(endpoint, { type: "view", ...query }, credential);
  const apply = async (state, action) => {
    const { project, chat, revision } = state;
    return (await request("workspace", { project, chat, revision, action }, "", url, url)).json();
  };
  let state = await apply({}, { type: "load" });
  state = await apply(state, { type: "add", name: "Project", folder: data, shared: false });
  state = await apply(state, { type: "newChat", title: "Conversation" });
  state = await apply(state, { type: "message", body: "Read me" });
  const { project, chat } = state;
  assert.deepEqual((await (await read({})).json()).entries, [{ id: project, name: "Project" }]);
  assert.deepEqual((await (await read({ project })).json()).entries, [{ id: chat, name: "Conversation" }]);
  assert.equal((await (await read({ project, chat })).json()).messages[0].body, "Read me");
  assert.equal((await read({ project, chat, action: { type: "removeChat" } })).status, 422);
  assert.equal((await request(endpoint, { type: "message", body: "Denied" }, credential)).status, 422);
  assert.equal((await apply(state, { type: "load" })).revision, state.revision);
  await apply(state, { type: "archiveChat", value: true });
  assert.equal((await read({ project, chat })).status, 409);
  await manage({ type: "revoke", id: grant.grants[0].id });
  assert.equal((await read({})).status, 401);
});

async function connectLocal(t, mode, provider = "codex") {
  const { resolve } = await import("node:path");
  const peer = await agentHost(t, {
    ["BRAINCODE_" + provider.toUpperCase()]: JSON.stringify([process.execPath, resolve(`scripts/fixture-${provider}.mjs`), mode]),
  });
  await peer.work();
  await peer.work({ type: "add", name: "Demo", folder: null, shared: false });
  await peer.work({ type: "newChat", title: "Local CLI" });
  assert.equal((await peer.agent("status"))[provider], null);
  await peer.agent("connect", { provider });
  return peer;
}

test("local CLI validates model effort, isolates streams and interrupts a turn", { timeout: 20000 }, async t => {
  const { setTimeout: delay } = await import("node:timers/promises");
  const { work, agent, settle } = await connectLocal(t, "session");
  const ready = await settle();
  assert.equal(ready.phase, "ready");
  assert.equal(ready.provider, "codex");
  assert.equal(JSON.stringify(ready).includes("private@"), false);
  assert.deepEqual(ready.models.choices.map(m => m.id), ["small", "large"]);
  await agent("prompt", { model: "small", effort: "high", body: "invalid" }, 400);
  await agent("prompt", { model: "large", effort: "high", body: "Hello" });
  assert.equal((await settle()).effort, "high");
  assert.deepEqual((await work()).map(m => m.body), ["Hello", "Turn 1 (large/high) ✓"]);
  await agent("prompt", { body: "wait", model: "small" });
  while (!(await work()).at(-1).body) await delay(25);
  await agent("cancel");
  assert.equal((await settle()).phase, "offline");
  const partial = (await work()).at(-1);
  assert.equal(partial.status, "cancelled");
  assert.equal(partial.body, "Turn 2 (small/low) ");
});

test("local CLI refuses missing sign-in, key billing and unexpected write access", { timeout: 20000 }, async t => {
  for (const [mode, error] of [["signed-out", "codexLogin"], ["key", "accountUnsupported"], ["unsafe", "policyMismatch"]]) {
    const { work, settle } = await connectLocal(t, mode);
    const status = await settle();
    assert.equal(status.phase, "offline");
    assert.equal(status.error, error);
    assert.deepEqual(await work(), []);
  }
});

test("stream-json controls select and reset effort without leaking child text", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { work, agent, settle } = await agentHost(t, {
    BRAINCODE_CLAUDE: JSON.stringify([process.execPath, resolve("scripts/fixture-claude.mjs")]),
  });
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Stream" });
  await agent("connect", { provider: "claude" });
  const ready = await settle();
  assert.equal(ready.phase, "ready");
  assert.deepEqual(ready.commands, [{ name: "review", description: "Review changes" }]);
  assert.equal(JSON.stringify(ready).includes("private@"), false);
  await agent("prompt", { model: "large", effort: "high", body: "Hello", plan: true });
  assert.equal((await settle()).models.current, "large");
  assert.equal((await work()).at(-1).plan, true);
  assert.equal((await work()).at(-1).body, "large/high\n\n✓");
  await agent("prompt", { model: "default", body: "wait" });
  while (!(await work()).at(-1).body) await delay(25);
  await agent("cancel");
  assert.equal((await settle()).error, "cancelled");
  assert.equal((await work()).at(-1).body, "default/null");
});

test("known ACP launchers restrict tools, select effort and refuse relaxed permissions", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const peer = (...args) => JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), ...args]);
  const { work, agent, settle } = await agentHost(t, { BRAINCODE_ANTIGRAVITY: peer(), BRAINCODE_COPILOT: peer() });
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Launchers" });
  await agent("connect", { provider: "antigravity" });
  const ready = await settle();
  assert.deepEqual(ready.models.choices[0].efforts, ["low", "high"]);
  await agent("prompt", { plan: true, body: "Plan", access: "read" }, 400);
  await agent("prompt", { effort: "max", body: "No" }, 400);
  await agent("prompt", { effort: "low", body: "Hello" });
  assert.equal((await settle()).models.choices[0].defaultEffort, "low");
  assert.equal((await work()).at(-1).body, "Turn 1 (small/low) ✓");
  await agent("prompt", { model: "large", body: "Hello" });
  assert.deepEqual((await settle()).models.choices[1].efforts, ["high", "max"]);
  await work();
  await agent("disconnect");
  await agent("connect", { provider: "copilot" });
  assert.deepEqual((await settle()).models.choices, []);
  await agent("prompt", { plan: true, body: "Plan", access: "ask" }, 400);
  await agent("prompt", { plan: true, body: "Plan", access: "read" });
  assert.equal((await settle()).phase, "ready");
  assert.equal((await work()).at(-1).plan, true);
  await agent("prompt", { body: "Hello" });
  assert.equal((await settle()).phase, "ready");
  assert.equal((await work()).at(-1).body, "Turn 2 (small) ✓");

  const relaxed = await agentHost(t, { BRAINCODE_ANTIGRAVITY: peer("unsafe"), BRAINCODE_COPILOT: peer("unsafe") });
  await relaxed.work();
  await relaxed.work({ type: "add", name: "Demo", folder: null, shared: false });
  await relaxed.work({ type: "newChat", title: "Relaxed" });
  for (const provider of ["antigravity", "copilot"]) {
    await relaxed.agent("connect", { provider });
    assert.equal((await relaxed.settle()).error, "policyMismatch");
  }
});

test("supervised sessions wait for each answer and record what happened", { timeout: 30000 }, async t => {
  const { resolve } = await import("node:path");
  const peer = name => JSON.stringify([process.execPath, resolve("scripts/fixture-" + name + ".mjs")]);
  const { work, agent, settle, approval } = await agentHost(t, {
    BRAINCODE_CODEX: peer("codex"), BRAINCODE_CLAUDE: peer("claude"),
    BRAINCODE_ANTIGRAVITY: peer("agent"), BRAINCODE_COPILOT: peer("agent"),
  });
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Supervised" });
  let previous;
  for (const provider of ["codex", "claude", "antigravity", "copilot"]) {
    await agent("connect", { provider, access: "ask" });
    assert.equal((await settle()).access, "ask");
    await agent("prompt", { body: "work", access: "ask" });
    const run = await approval();
    if (previous) await agent("decide", { id: previous.id, allow: true }, 409);
    previous = run;
    assert.deepEqual([run.kind, run.detail.trim()], ["command", "make test"]);
    assert.equal(JSON.stringify(run).includes("token"), false);
    await agent("decide", { id: run.id, allow: true });
    await agent("decide", { id: run.id, allow: false }, 409);
    const patch = await approval();
    assert.equal(patch.kind, "edit");
    assert.match(patch.detail, /-old\n\+new/);
    await agent("decide", { id: patch.id, allow: false });
    assert.equal((await settle()).phase, "ready");
    const reply = (await work()).at(-1);
    assert.match(reply.body, /accept,decline$/);
    assert.deepEqual(reply.steps.map(step => [step.kind, step.status]), [["command", "done"], ["edit", "declined"]]);
    assert.match(reply.steps[0].detail, /2 passed/);

    // A command allowed for the session passes in later turns. Edits never offer that.
    if (provider !== "copilot") {
      await agent("prompt", { body: "work", access: "ask" });
      const again = await approval();
      assert.equal(again.repeats, true);
      await agent("decide", { id: again.id, allow: false, always: true }, 409);
      await agent("decide", { id: again.id, allow: true, always: true });
      const change = await approval();
      assert.equal(change.repeats, false);
      await agent("decide", { id: change.id, allow: true, always: true }, 409);
      await agent("decide", { id: change.id, allow: false });
      await settle();
      await work();
      await agent("prompt", { body: "work", access: "ask" });
      const next = await approval();
      assert.equal(next.kind, "edit");
      await agent("decide", { id: next.id, allow: false });
      await settle();
      assert.match((await work()).at(-1).body, /accept,decline$/);
      await agent("disconnect");
      await agent("connect", { provider, access: "ask" });
      await settle();
    }

    // Edits inside the project pass on their own. Codex leaves that to its sandbox, so it still asks here.
    await agent("prompt", { body: "work", access: "edit" });
    await agent("decide", { id: (await approval()).id, allow: false });
    if (provider === "codex") await agent("decide", { id: (await approval()).id, allow: true });
    await settle();
    assert.match((await work()).at(-1).body, /decline,accept$/);

    await agent("prompt", { body: "work" });
    await approval();
    await agent("cancel");
    assert.deepEqual((await settle()).approvals, []);
    assert.equal((await work()).at(-1).status, "cancelled");
    await agent("disconnect");
  }
  await agent("connect", { provider: "claude" });
  await settle();
  await agent("prompt", { body: "work", access: "edit" }, 400);
  await agent("prompt", { body: "Hello" });
  await settle();
});

test("attachments reach each agent, stay with their message and respect capabilities", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const peer = name => JSON.stringify([process.execPath, resolve("scripts/fixture-" + name + ".mjs")]);
  const { work, agent, settle, call } = await agentHost(t, {
    BRAINCODE_CODEX: peer("codex"), BRAINCODE_CLAUDE: peer("claude"), BRAINCODE_ANTIGRAVITY: peer("agent"), BRAINCODE_COPILOT: peer("agent"),
  });
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Files" });
  // Larger than the default body limit.
  const image = { name: "shot.png", mime: "image/png", data: "iVBORw0KGgo" + "A".repeat(4 * 1024 * 1024 - 11) };
  const note = { name: "note.txt", mime: "text/plain", data: "remember" };
  for (const provider of ["codex", "claude", "antigravity"]) {
    await agent("connect", { provider });
    assert.equal((await settle()).images, true);
    await agent("prompt", { body: "Look", files: [image, note] });
    assert.equal((await settle()).phase, "ready");
    const messages = await work();
    assert.match(messages.at(-1).body, /Look\n\n<attachment name="note.txt">\nremember\n<\/attachment>/);
    assert.equal(messages.at(-2).body, "Look");
    assert.deepEqual(messages.at(-2).attachments.map(file => file.name), ["shot.png", "note.txt"]);
    assert.equal(JSON.stringify(messages).includes(image.data), false);
    const [stored] = messages.at(-2).attachments;
    assert.deepEqual(await call("attachment", { id: stored.id }), image);
    await call("attachment", { id: stored.id, chat: 999 }, 409);
    await agent("disconnect");
  }
  await agent("connect", { provider: "copilot" });
  assert.equal((await settle()).images, false);
  await agent("prompt", { body: "Look", files: [image] }, 400);
  await agent("prompt", { body: "", files: [note] });
  await settle();
  await work();
  await work({ type: "removeChat" });
});

test("usage keeps reported limits and counts each reply once", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const fixture = name => JSON.stringify([process.execPath, resolve("scripts/fixture-" + name + ".mjs")]);
  const { work, agent, settle, call } = await agentHost(t, { BRAINCODE_CODEX: fixture("codex"), BRAINCODE_CLAUDE: fixture("claude"), BRAINCODE_ANTIGRAVITY: fixture("agent") });
  await work();
  await work({ type: "add", name: "Usage", folder: null, shared: false });
  await work({ type: "newChat", title: "Usage" });
  for (const provider of ["codex", "claude"]) {
    await agent("connect", { provider, access: "read" });
    assert.equal((await settle()).phase, "ready");
    for (const body of ["One", "Two"]) {
      await agent("prompt", { body });
      assert.equal((await settle()).phase, "ready");
      await work();
    }
    await agent("disconnect");
  }
  assert.equal((await call("usage", { days: 7, refresh: true })).chat.turns, 4);
  const usage = await call("usage", { days: 7 });
  assert.deepEqual(usage.limits.map(l => [l.provider, l.minutes, Math.round(l.used)]),
    [["claude", 300, 83], ["codex", 300, 12], ["codex", 10080, 40]]);
  assert.deepEqual(usage.models.map(m => [m.provider, m.turns, m.input, m.cached, m.output]),
    [["codex", 2, 2000, 1200, 100], ["claude", 2, 200, 140, 10]]);
  assert.deepEqual((await call("usage", { days: 90 })).models.map(m => m.cost_usd), [null, 0.004]);
  assert.deepEqual(usage.chat, { input: 2200, cached: 1340, output: 110, reasoning: 30,
    processed: 2310, partial: false, turns: 4, reported: 4, priced: 2, cost_usd: 0.004 });
  const fresh = await call("usage", { days:7, agy:true });
  assert.equal(fresh.limits.find(l=>l.provider==="antigravity").used,25);
  await call("usage", { days: 0 }, 400);
  await work({ type: "removeChat" });
  assert.equal((await call("usage", { days: 7 })).models.length, 2);
});

test("a project can be committed, pushed and opened in an editor", { timeout: 30000 }, async t => {
  const { mkdtemp, writeFile, readFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { spawnSync } = await import("node:child_process");
  const { setTimeout: delay } = await import("node:timers/promises");
  if (spawnSync("git", ["--version"]).status !== 0) return t.skip("Git is not installed");
  const base = await mkdtemp(resolve("target/git-test-"));
  const folder = resolve(base, "repo");
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: args[0] === "init" ? base : folder, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git("init", "--bare", "remote.git");
  git("init", "repo");
  git("config", "user.name", "Test");
  git("config", "user.email", "test@example.invalid");
  git("config", "commit.gpgsign", "false");
  git("config", "core.autocrlf", "false");
  const opened = resolve(base, "opened.json");
  const { work, call } = await agentHost(t, { BRAINCODE_EDITOR: JSON.stringify([process.execPath, "-e",
    `require("fs").writeFileSync(${JSON.stringify(opened)}, JSON.stringify(process.argv.slice(1)))`]) });
  await work();
  await work({ type: "add", name: "Repo", folder, shared: false });
  const root = (await call("workspace", { action: { type: "load" } })).projects[0].folder;
  await call("github", { folder: root }, 400);
  git("remote", "add", "origin", "git@github.com:example/changed.git");
  await call("github", { folder: root, repo: "example/previous", number: 1 }, 409);
  const proposal = {
    folder: root, repo: "example/changed", source: { head: "feature", oid: "a".repeat(40) },
    base: "main", draft: true, title: "New feature", body: "", confirmed: true,
  };
  for (const patch of [{ confirmed: false }, { title: " " }, { base: "feature" }, { base: "" }]) {
    await call("github/create", { ...proposal, ...patch }, 400);
  }
  await call("github/create", { ...proposal, repo: "example/previous" }, 409);
  git("remote", "remove", "origin");
  const act = (action, status) => call("git/write", { folder: root, action }, status);
  const view = () => call("git", { folder: root, revision: undefined });
  await writeFile(resolve(folder, "a.txt"), "a\n");
  await writeFile(resolve(folder, "b [1].txt"), "b\n");
  await act({ type: "stage", path: "../outside" }, 400);
  await act({ type: "commit", message: " " }, 400);
  await act({ type: "push" }, 400);
  assert.ok((await act({ type: "stage" })).ok);
  assert.ok((await act({ type: "unstage", path: "a.txt" })).ok);
  assert.deepEqual((await view()).changes.map(c => [c.path, c.staged]), [["b [1].txt", true], ["a.txt", false]]);
  assert.ok((await act({ type: "commit", message: "-first\n\nBody" })).ok);
  assert.equal(git("log", "-1", "--format=%B"), "-first\n\nBody");
  assert.deepEqual((await view()).changes.map(c => c.path), ["a.txt"]);
  await act({ type: "commit", message: "unconfirmed", all: true }, 400);
  await act({ type: "commit", message: "stale", all: true, reviewed: ["wrong"] }, 409);
  assert.ok((await act({ type: "commit", message: "second", all: true, reviewed: ["a.txt"] })).ok);
  const refused = await act({ type: "commit", message: "nothing" });
  assert.equal(refused.ok, false);
  assert.match(refused.output, /nothing to commit/);
  git("remote", "add", "origin", resolve(base, "remote.git"));
  assert.equal((await view()).remote, "origin");
  assert.ok((await act({ type: "push" })).ok);
  assert.equal((await view()).divergence, "+0 -0");
  await writeFile(resolve(folder, "a.txt"), "changed\n");
  assert.deepEqual((await view()).lines, [1, 1]);
  git("add", "a.txt");
  await writeFile(resolve(folder, "a.txt"), "changed\nagain\n");
  assert.deepEqual((await view()).lines, [2, 1]);
  git("reset", "-q", "HEAD", "--", "a.txt");
  await act({ type: "commit", message: "third", all: true, reviewed: ["a.txt"] });
  assert.equal((await view()).divergence, "+1 -0");
  assert.ok((await act({ type: "push" })).ok);
  assert.equal(git("--git-dir", resolve(base, "remote.git"), "log", "--all", "-1", "--format=%s"), "third");

  const first = git("symbolic-ref", "--short", "HEAD");
  assert.ok((await act({ type: "switch", branch: "feature/new", create: true })).ok);
  assert.equal((await view()).branch, "feature/new");
  await act({ type: "pull" }, 400);
  await act({ type: "switch", branch: "bad..name", create: true }, 400);
  await act({ type: "switch", branch: "-f", create: true }, 400);
  await act({ type: "switch", branch: "missing" }, 409);
  git("push", "origin", "HEAD:refs/heads/elsewhere");
  git("fetch", "origin");
  assert.deepEqual(await call("git", { folder: root, revision: undefined, branches: true }), { local: ["feature/new", first].sort(), remote: ["origin/elsewhere"] });
  assert.ok((await act({ type: "switch", branch: "origin/elsewhere" })).ok);
  assert.deepEqual([(await view()).branch, (await view()).upstream], ["elsewhere", "origin/elsewhere"]);
  await writeFile(resolve(folder, "a.txt"), "from elsewhere\n");
  await act({ type: "commit", message: "fourth", all: true, reviewed: ["a.txt"] });
  git("push", "origin", "HEAD:refs/heads/" + first);
  assert.ok((await act({ type: "switch", branch: first })).ok);
  assert.ok((await act({ type: "pull" })).ok);
  assert.equal(git("log", "-1", "--format=%s"), "fourth");

  const save = (patch, status) => call("files/write", { folder: root, path: "a.txt", before: "from elsewhere\n", text: "saved\r\n", ...patch }, status);
  await save({ path: "../outside" }, 400);
  await save({ path: ".git/config" }, 400);
  await save({ before: "old" }, 409);
  await save({ text: "a\0b" }, 400);
  assert.equal(await save(), true);
  assert.equal(await readFile(resolve(folder, "a.txt"), "utf8"), "saved\r\n");
  assert.deepEqual((await view()).changes.map(c => c.path), ["a.txt"]);

  await call("editor", { folder: root, path: "../outside" }, 400);
  assert.equal(await call("editor", { folder: root, path: "a.txt" }), true);
  let args;
  for (let n = 0; n < 100 && !args; n++) {
    await delay(50);
    args = await readFile(opened, "utf8").then(JSON.parse, () => undefined);
  }
  assert.deepEqual(args, [root, resolve(root, "a.txt")]);
});

test("drafts retain attachments across restarts and reject stale or cross-folder writes", { timeout: 15000 }, async t => {
  const { mkdtemp } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const env = { BRAINCODE_DATA_DIR: await mkdtemp(resolve("target/draft-test-")) };
  const first = await agentHost(t, env);
  await first.work();
  await first.work({ type: "add", name: "Draft", folder: null, shared: false });
  await first.work({ type: "newChat", title: "Draft" });
  const snapshot = await first.call("workspace", { action: { type: "load" } });
  const key = { project: snapshot.project, chat: snapshot.chat, folder: snapshot.projects[0].folder };
  const files = [{ name: "readme.txt", mime: "text/plain", data: "şöyle" }];
  assert.deepEqual(await first.call("draft", key), { body: "", files: [], version: 0 });
  await first.call("draft", { ...key, body: "One", version: 0, files });
  await first.call("draft", { ...key, body: "Two", version: 1 });
  await first.call("draft", { ...key, body: "Stale", version: 1 }, 409);
  await first.call("draft", { ...key, folder: "another", body: "Wrong", version: 2 }, 409);
  first.stop();
  const second = await agentHost(t, env);
  assert.deepEqual(await second.call("draft", key), { body: "Two", version: 2, files });
  await second.call("draft", { ...key, body: "", version: 2, files: [] });
  assert.deepEqual(await second.call("draft", key), { body: "", files: [], version: 3 });
  await second.call("draft", { ...key, body: "Keep", version: 3, files });
  const save = { ...key, type: "save", version: 4 };
  await second.call("shelf", { ...save, version: 3 }, 409);
  await second.call("shelf", save);
  const list = () => second.call("shelf", { type: "list" });
  const [row] = await list();
  assert.deepEqual(row.names, ["readme.txt"]);
  assert.equal(row.expired, false);
  const restore = { ...key, type: "restore", id: row.id, version: 5, expired: false };
  await second.call("shelf", { ...restore, id: "different-host" }, 409);
  await second.call("shelf", restore);
  assert.deepEqual(await second.call("draft", key), { body: "Keep", files, version: 6 });
  await second.call("shelf", restore, 409);
  await second.call("shelf", { ...save, version: 6 });
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(resolve(env.BRAINCODE_DATA_DIR, "workspace.sqlite3"));
  db.exec("UPDATE saved_prompts SET created=unixepoch()-86400");
  const [expired] = await list();
  assert.ok(expired.expired);
  await second.call("shelf", { ...restore, version: 7, id: expired.id }, 409);
  await second.call("shelf", { ...restore, version: 7, id: expired.id, expired: true });
  assert.deepEqual(await second.call("draft", key), { body: "Keep", files: [], version: 8 });
  db.exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<100)
    INSERT INTO saved_prompts(id,body,files,names) SELECT i,'Saved','[]','[]' FROM n`);
  await second.call("shelf", { ...save, version: 8 }, 409);
  assert.equal((await list()).length, 100);
  assert.equal((await second.call("draft", key)).body, "Keep");
  db.close();
});

test("follow-ups drain in order once and remain paused after cancellation and host restart", { timeout: 25000 }, async t => {
  const { mkdtemp } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const env = { BRAINCODE_DATA_DIR: await mkdtemp(resolve("target/queue-test-")),
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "session"]) };
  let peer = await agentHost(t, env);
  await peer.work();
  await peer.work({ type: "add", name: "Demo", folder: null, shared: false });
  await peer.work({ type: "newChat", title: "Queue" });
  const initial = await peer.call("workspace", { action: { type: "load" } });
  const waitForApproval = async () => {
    for (;;) {
      const state = await peer.agent("status");
      if (state.approvals.length) return state.approvals[0].id;
      await delay(25);
    }
  };
  const answer = async () => peer.agent("decide", { id: await waitForApproval(), allow: false });
  const connect = async () => {
    await peer.agent("connect", { provider: "codex", access: "ask" });
    assert.equal((await peer.settle()).phase, "ready");
  };
  await connect();
  await peer.agent("prompt", { body: "One" });
  await waitForApproval();
  const files = [{ name: "note.txt", mime: "text/plain", data: "Queued attachment" }];
  const [second] = (await peer.agent("enqueue", { body: "Two", files })).queue;
  const [,third] = (await peer.agent("enqueue", { body: "Three" })).queue;
  const change = (id, operation, body) => peer.agent("changeQueue", { id, operation, body });
  await change(third.id, "edit", "Priority");
  assert.equal((await change(third.id, "first")).queue[0].body, "Priority");
  const extra = (await peer.agent("enqueue", { body: "Remove me" })).queue.at(-1);
  await change(extra.id, "remove");
  await answer(); await answer();
  await waitForApproval();
  const history = await peer.work();
  assert.deepEqual(history.filter(m => !m.status).map(m => m.body), ["One", "Priority"]);
  await peer.agent("cancel");
  assert.equal((await peer.settle()).queue[0].id, second.id);
  await peer.work();
  peer.stop();
  peer = await agentHost(t, env);
  await peer.work({ type: "load" }, { project: initial.project, chat: initial.chat });
  await connect();
  assert.equal((await peer.agent("status")).queue[0].id, second.id);
  await peer.agent("resume", { id: second.id });
  await peer.agent("resume", { id: second.id }, 409);
  await answer(); await answer();
  assert.deepEqual((await peer.settle()).queue, []);
  const final = await peer.work();
  assert.deepEqual(final.filter(m => !m.status).map(m => m.body), ["One", "Priority", "Two"]);
  assert.equal(final.at(-2).attachments[0].name, "note.txt");
});

test("a queued message joins the running turn, and stays queued when the agent refuses or finishes first", { timeout: 25000 }, async t => {
  const { setTimeout: delay } = await import("node:timers/promises");
  const until = async (agent, ready) => {
    for (;;) {
      const state = await agent("status");
      if (ready(state)) return state;
      await delay(25);
    }
  };
  const notes = reply => (reply.steps ?? []).filter(step => step.kind === "message").map(step => [step.detail, step.at]);
  const { work, agent, settle } = await connectLocal(t, "session");
  await settle();
  await agent("prompt", { body: "wait" });
  await until(agent, state => state.phase === "running");
  await agent("enqueue", { body: "First", steer: true });
  await until(agent, state => !state.queue.length);
  const [plain] = (await agent("enqueue", { body: "Refuse" })).queue;
  assert.deepEqual((await agent("status")).steering, []);
  await agent("changeQueue", { id: plain.id, operation: "steer" });
  assert.deepEqual((await until(agent, state => !state.steering.length)).queue.map(row => row.body), ["Refuse"]);
  await agent("changeQueue", { id: plain.id, operation: "remove" });
  const [command] = (await agent("enqueue", { body: "/review", steer: true })).queue;
  assert.deepEqual((await agent("status")).steering, []);
  await agent("changeQueue", { id: command.id, operation: "steer" }, 400);
  await agent("changeQueue", { id: command.id, operation: "remove" });
  await agent("enqueue", { body: "Late", steer: true });
  await until(agent, state => state.phase === "ready" && !state.queue.length);
  const rows = await work();
  assert.deepEqual(rows.filter(row => !row.status).map(row => row.body), ["wait", "Late"]);
  assert.match(rows[1].body, /Heard First$/);
  assert.deepEqual(notes(rows[1]), [["First", rows[1].body.indexOf("\n\nHeard")]]);
  // The agent may have this one already, so only the user sends it again.
  await agent("prompt", { body: "wait" });
  await agent("enqueue", { body: "Unanswered", steer: true });
  assert.deepEqual((await settle()).queue.map(row => row.body), ["Unanswered"]);
  await delay(300);
  assert.equal((await agent("status")).phase, "ready");
  assert.equal((await agent("status")).queue.length, 1);

  const claude = await connectLocal(t, "session", "claude");
  await claude.settle();
  await claude.agent("prompt", { body: "wait" });
  await claude.agent("enqueue", { body: "First", steer: true });
  await until(claude.agent, state => !state.queue.length);
  await claude.agent("enqueue", { body: "Late", steer: true });
  assert.deepEqual((await claude.settle()).queue, []);
  const [, reply] = await claude.work();
  assert.equal(reply.body, "default/null\n\nHeard First\n\nHeard Late");
  assert.deepEqual(notes(reply).map(([text]) => text), ["First", "Late"]);
});

test("conversations leave the list, return on new messages and can be marked unread", { timeout: 20000 }, async t => {
  const { work, agent, settle, call } = await connectLocal(t, "session");
  await settle();
  await agent("prompt", { body: "wait" });
  const apply = async (action, status) => {
    const { revision } = await call("workspace", { action: { type: "load" } });
    return call("workspace", { revision, action }, status);
  };
  const shelve = (kind, until, status) => apply({ type: "shelve", kind, until }, status);
  assert.equal(await shelve("settled", undefined, 409), "running");
  await agent("cancel");
  await settle();
  await work();
  const shelf = async () => (await call("workspace", { action: { type: "load" } })).chats[0];
  const status = async (seen = []) => Object.values(await call("activity", { seen }))[0]?.status;
  await shelve("settled", 5, 400);
  await shelve("later", undefined, 400);
  await shelve("snoozed", undefined, 400);
  assert.equal((await shelve("settled")).chats[0].shelf, "settled");
  assert.equal((await apply({ type: "message", body: "New" })).chats[0].shelf, undefined);
  const soon = Math.floor(Date.now() / 1000) + 600;
  const snoozed = (await shelve("snoozed", soon)).chats[0];
  assert.deepEqual([snoozed.shelf, snoozed.until, await status()], ["snoozed", soon, undefined]);
  const view = await shelve("snoozed", 1);
  assert.deepEqual([view.chats[0].shelf, await status()], [undefined, "due"]);
  const seen = [[view.chat, view.chats[0].latest]];
  assert.equal(await status([[view.chat, 0]]), "due");
  assert.equal(await status(seen), undefined);
  await shelve("unread");
  assert.equal(await status(), "unread");
  assert.equal(await status(seen), undefined);
  await shelve("settled");
  assert.equal(await status(seen), undefined);
  assert.equal((await shelf()).shelf, "settled");
  assert.equal((await shelve(null)).chats[0].shelf, undefined);
});

test("reviewed history goes to the chosen provider once, separately from saved requests", { timeout: 20000 }, async t => {
  const { work, agent, settle, call } = await connectLocal(t, "handoff");
  assert.equal((await settle()).phase, "ready");
  const view = await call("workspace", { action: { type: "load" } });
  const handoff = transfer(view, await agent("status"));
  await agent("prompt", { body: "Continue", handoff: { ...handoff, text: "Authorization: Bearer fixture" } }, 400);
  await agent("prompt", { body: "Continue", handoff: { ...handoff, session: "stale" } }, 409);
  assert.deepEqual(await work(), []);
  for (const bad of [{ ...handoff, provider: "claude" }, { ...handoff, text: "a".repeat(12001) }]) {
    await agent("prompt", { body: "Continue", handoff: bad }, 400);
  }
  await agent("prompt", { body: "Continue", handoff });
  assert.equal((await settle()).phase, "ready");
  assert.equal((await work())[0].body, "Continue");
  await agent("prompt", { body: "Next" });
  assert.equal((await settle()).phase, "ready");
  assert.equal((await work()).at(-1).status, "complete");
});

test("turn snapshots survive restart and restore only unchanged files in the original unshared checkout", { timeout: 25000 }, async t => {
  const { mkdtemp, writeFile, readFile, rename } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const { setTimeout: delay } = await import("node:timers/promises");
  const folder = await mkdtemp(resolve("target/restore-test-"));
  const git = (...args) => execFileSync("git", args, { cwd: folder, encoding: "utf8" });
  git("init", "-q");
  const write = (name, text) => writeFile(resolve(folder, name), text);
  const read = name => readFile(resolve(folder, name), "utf8");
  await write("code.txt", "staged");
  git("add", "code.txt");
  await write("code.txt", "unsaved work");
  await write("other.txt", "original");
  await write("lost.txt", "missing later");
  await write(".gitignore", "ignored.txt\n");
  await write("ignored.txt", "private");
  await write(".env.local", "test data");
  const env = { BRAINCODE_DATA_DIR: await mkdtemp(resolve("target/restore-data-")),
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "session"]) };
  let peer = await agentHost(t, env);
  await peer.work();
  await peer.work({ type: "add", name: "Demo", folder, shared: false });
  await peer.work({ type: "newChat", title: "Undo" });
  const { project, chat } = await peer.call("workspace", { action: { type: "load" } });
  await peer.agent("connect", { provider: "codex", access: "ask" });
  assert.equal((await peer.settle()).phase, "ready");
  await peer.agent("prompt", { body: "Change files" });
  while (!(await peer.agent("status")).approvals.length) await delay(25);
  await write("code.txt", "new work");
  await write("other.txt", "agent edit");
  await write("ignored.txt", "changed privately");
  await write(".env.local", "still private");
  await rename(resolve(folder, "lost.txt"), resolve(folder, "new.txt"));
  await peer.agent("cancel");
  await peer.settle();
  const reply = (await peer.work()).at(-1);
  assert.equal(reply.checkpoint, "partial");
  const message = reply.id;
  peer.stop();
  peer = await agentHost(t, env);
  await peer.work({ type: "load" }, { project, chat });
  const inspect = (input, code) => peer.call("checkpoint", { message, ...input }, code);
  assert.deepEqual((await inspect({})).map(e => e.path), ["code.txt", "lost.txt", "new.txt", "other.txt"]);
  await inspect({ chat: chat + 1 }, 409);
  await inspect({ path: "../code.txt", restore: true }, 409);
  await inspect({ path: "new.txt", restore: true }, 400);
  assert.equal((await inspect({ path: "other.txt" })).safe, true);
  await write("other.txt", "later edit");
  await inspect({ path: "other.txt", restore: true }, 409);
  assert.equal(await read("other.txt"), "later edit");
  await inspect({ path: "lost.txt", restore: true });
  assert.equal(await read("lost.txt"), "missing later");
  const path = "code.txt";
  assert.deepEqual(await inspect({ path }), { before: "unsaved work", after: "new work", safe: true, restored: false });
  const firstBranch = git("symbolic-ref", "HEAD").trim();
  git("symbolic-ref", "HEAD", "refs/heads/other-branch");
  await inspect({ path, restore: true }, 409);
  git("symbolic-ref", "HEAD", firstBranch);
  await inspect({ path, restore: true });
  assert.equal(await read(path), "unsaved work");
  assert.equal(git("show", ":code.txt"), "staged");
  await inspect({ path, restore: true }, 409);
  await peer.work({ type: "edit", folder, name: "Demo", shared: true });
  await inspect({ path }, 409);
});

test("overlapping turns in separate conversations cannot restore each other's edits", { timeout: 20000 }, async t => {
  const { mkdtemp } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const { setTimeout: delay } = await import("node:timers/promises");
  const folder = await mkdtemp(resolve("target/overlap-"));
  execFileSync("git", ["init", "-q", folder]);
  const { work, call, agent, settle } = await agentHost(t, {
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "session"]),
  });
  await work();
  await work({ type: "add", name: "Demo", folder, shared: false });
  const chats = [];
  for (const title of ["First", "Second"]) {
    await work({ type: "newChat", title });
    const { chat } = await call("workspace", { action: { type: "load" } });
    chats.push(chat);
    await agent("connect", { provider: "codex", access: "ask" });
    assert.equal((await settle()).phase, "ready");
    await agent("prompt", { body: title });
    while (!(await agent("status")).approvals.length) await delay(25);
    await work();
  }
  for (const chat of chats) {
    await work({ type: "load" }, { chat });
    await agent("cancel");
    await settle();
    assert.equal((await work()).at(-1).checkpoint, "unavailable");
  }
});

test("quota failures preserve the original request and switching agents does not retry it", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const { agent, work, settle, call } = await agentHost(t, {
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "quota"]),
    BRAINCODE_CLAUDE: JSON.stringify([process.execPath, resolve("scripts/fixture-claude.mjs")]),
  });
  await work();
  await work({ type: "add", name: "Limits", folder: null, shared: false });
  await work({ type: "newChat", title: "Switch" });
  await agent("connect", { provider: "codex" });
  assert.equal((await settle()).phase, "ready");
  await agent("prompt", { body: "Original" });
  const exhausted = await settle();
  assert.equal(exhausted.error, "quota");
  assert.equal(exhausted.limits.find(w => w.key === "codex/primary").used, 100);
  assert.deepEqual((await work()).map(m => m.status), [null, "quota"]);
  await agent("connect", { provider: "claude" });
  assert.equal((await settle()).phase, "ready");
  assert.equal((await work()).length, 2);
  await agent("prompt", { body: "Exhausted" });
  const second = await settle();
  assert.equal(second.error, "quota");
  const blocked = second.limits.find(w => w.provider === "claude");
  assert.equal(blocked.used, null);
  assert.equal(blocked.status, "rejected");
  assert.ok(blocked.resets > Date.now() / 1000);
  const usage = await call("usage", { days: 1 });
  assert.equal(usage.chat.partial, true);
  assert.equal(usage.chat.turns, 2);
  assert.equal(usage.chat.reported, 0);
});

test("a successful last turn pauses automatic queue advancement without consuming the entry", { timeout: 20000 }, async t => {
  const { setTimeout: delay } = await import("node:timers/promises");
  const { work, agent, settle } = await connectLocal(t, "last-turn");
  await settle();
  await agent("disconnect");
  await agent("connect", { provider: "codex", access: "ask" });
  await settle();
  await agent("prompt", { body: "First" });
  const approval = async () => {
    for (;;) {
      const state = await agent("status");
      if (state.approvals.length) return state.approvals[0].id;
      await delay(25);
    }
  };
  const id = await approval();
  const queued = await agent("enqueue", { body: "Hold" });
  await agent("decide", { id, allow: false });
  await agent("decide", { id: await approval(), allow: false });
  const ready = await settle();
  assert.deepEqual(ready.queue, queued.queue);
  await work();
  await agent("resume", { id: ready.queue[0].id }, 409);
  await agent("prompt", { body: "Do not send" }, 409);
  assert.deepEqual((await agent("status")).queue, queued.queue);
  assert.equal(ready.limits.find(w => w.key === "codex/primary").used, 100);
  assert.deepEqual((await work()).map(m => m.status), [null, "complete"]);
});

test("a provider reporting only processed totals is counted once and marked partial", { timeout: 20000 }, async t => {
  const { agent, settle, work, call } = await connectLocal(t, "partial");
  await settle();
  for (const body of ["First", "Second"]) {
    await agent("prompt", { body });
    await settle();
    await work();
  }
  const { chat } = await call("usage", { days: 7 });
  assert.equal(chat.partial, true);
  assert.equal(chat.processed, 750);
  assert.equal(chat.reasoning, null);
});

test("fork preserves history and rewind replaces only an empty draft after revision checks", async t => {
  const { work, call, agent, settle } = await connectLocal(t, "session");
  await settle();
  const files = [{ name: "example.txt", mime: "text/plain", data: "example" }];
  await agent("prompt", { body: "First", model: "small", files });
  await settle();
  await work();
  await work({ type: "message", body: "Private note" });
  const source = await call("workspace", { action: { type: "load" } });
  const [prompt, reply, note] = source.messages;
  const folder = source.projects[0].folder;
  const rewind = { type: "recall", message: prompt.id, latest: note.id, rewind: true };
  await call("workspace", { action: { ...rewind, latest: reply.id } }, 409);
  for (const message of [reply.id, note.id]) {
    await call("workspace", { action: { ...rewind, message } }, 409);
  }
  const branch = await work({ type: "fork", title: "Branch", message: reply.id });
  assert.deepEqual(branch.map(m => m.body), [prompt.body, reply.body]);
  assert.notEqual(branch[0].attachments[0].id, prompt.attachments[0].id);
  assert.equal((await call("usage", { days: 7 })).chat.turns, 0);
  await call("workspace", { action: rewind }, 409);
  assert.deepEqual(await work({ type: "load" }, { chat: source.chat }), source.messages);
  await call("workspace", { action: rewind, revision: source.revision }, 409);
  assert.deepEqual(await work({ ...rewind, rewind: false }), source.messages);
  const draft = await call("draft", { folder });
  assert.deepEqual(draft, { body: "First", files, version: 1 });
  await call("workspace", { action: rewind }, 409);
  assert.equal((await agent("status")).phase, "ready");
  await call("draft", { folder, body: "", files: [], version: draft.version });
  assert.deepEqual(await work(rewind), []);
  assert.equal((await agent("status")).phase, "offline");
  assert.deepEqual(await call("draft", { folder }), { ...draft, version: 3 });
  const other = (await call("workspace", { action: { type: "load" } })).chats.find(c => c.title === "Branch").id;
  assert.deepEqual(await work({ type: "load" }, { chat: other }), branch);
  assert.deepEqual(await call("attachment", { id: branch[0].attachments[0].id }), files[0]);
});

test("context follows the current session and a fresh start preserves local history", async t => {
  const { work, agent, settle } = await connectLocal(t, "session");
  assert.equal((await settle()).context, null);
  await agent("prompt", { body: "One", model: "small" });
  const first = await settle();
  assert.deepEqual(first.context, { used: 640, size: 8192 });
  assert.equal(first.turns, 1);
  await agent("fresh", {}, 409);
  await work();
  await agent("prompt", { body: "Two", model: "small" });
  const second = await settle();
  assert.equal(second.turns, 2);
  assert.equal(second.context, null);
  const history = await work();
  assert.equal((await agent("fresh")).phase, "offline");
  await agent("connect", { provider: "codex" });
  const next = await settle();
  assert.equal(next.turns, 0);
  assert.equal(next.context, null);
  assert.deepEqual(await work(), history);
  await agent("prompt", { body: "Three", model: "small" });
  await settle();
  assert.match((await work()).at(-1).body, /^Turn 1 /);
});

test("planning enforces read-only access and retains the proposal when branching", async t => {
  const { work, agent, settle } = await connectLocal(t, "planning");
  await settle();
  const request = { plan: true, body: "Design a fix", model: "small" };
  for (const access of ["ask", "edit"]) await agent("prompt", { ...request, access }, 400);
  assert.deepEqual(await work(), []);
  assert.equal((await agent("prompt", { ...request, access: "read" })).planning, true);
  assert.equal((await settle()).phase, "ready");
  const [prompt, proposal] = await work();
  assert.equal(prompt.body, request.body);
  assert.equal(proposal.plan, true);
  assert.equal(proposal.status, "complete");
  assert.equal(proposal.checkpoint, undefined);
  const branch = await work({ type: "fork", message: proposal.id, title: "Plan review" });
  assert.equal(branch.at(-1).plan, true);
});

test("Copilot blocks planning before disclosure if mode or permissions are not confirmed", async t => {
  const { resolve } = await import("node:path");
  for (const mode of ["ignore-mode", "relax"]) {
    const { work, agent, settle } = await agentHost(t, {
      BRAINCODE_COPILOT: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), mode]),
    });
    await work();
    await work({ type: "add", name: "Demo", folder: null, shared: false });
    await work({ type: "newChat", title: "Policy" });
    await agent("connect", { provider: "copilot", access: "read" });
    assert.equal((await settle()).phase, "ready");
    await agent("prompt", { body: "Plan", plan: true, access: "read" });
    assert.equal((await settle()).error, "policyMismatch");
    assert.equal((await work()).at(-1).body, "");
  }
});

test("questions are scoped, validated and answered once without approving tools", { timeout: 15000 }, async t => {
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { call, work, settle, agent } = await agentHost(t, {
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "questions"]),
    BRAINCODE_CLAUDE: JSON.stringify([process.execPath, resolve("scripts/fixture-claude.mjs")]),
  });
  async function ask(provider) {
    await agent("connect", { provider, access: provider === "codex" ? "read" : "ask" });
    assert.equal((await settle()).phase, "ready");
    await agent("prompt", { body: "Questions" });
    let status;
    do {
      await delay(25);
      status = await agent("status");
      assert.equal(status.phase, "running");
    } while (!status.question);
    assert.deepEqual(status.approvals, []);
    return status.question;
  }
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Questions" });
  const { chat } = await call("workspace", { action: { type: "load" } });
  const { id, questions } = await ask("codex");
  assert.equal(questions.length, 2);
  assert.deepEqual(await call("questions", {}), [chat]);
  const files = [{ name: "scope.txt", mime: "text/plain", data: "Check UI" }];
  const answers = [{ selected: [0], text: "" }, { selected: [], text: "Build", files }];
  await agent("answer", { id, answers: [{ ...answers[0], files }, answers[1]] }, 400);
  for (const file of [{ ...files[0], mime: "image/png", data: "iVBORw0KGgo=" }, { ...files[0], data: "a".repeat(262145) }]) {
    await agent("answer", { id, answers: [answers[0], { ...answers[1], files: [file] }] }, 400);
  }
  assert.equal((await agent("status")).question.id, id);
  await agent("decide", { id, allow: true }, 409);
  await agent("answer", { id, answers: [] }, 400);
  for (const selected of [[0, 1], [5], []]) {
    await agent("answer", { id, answers: [{ selected, text: "" }, answers[1]] }, 400);
  }
  await agent("answer", { id: id + 1, answers }, 409);
  await agent("answer", { id, answers });
  await agent("answer", { id, answers }, 409);
  assert.equal((await settle()).phase, "ready");
  const result = (await work()).at(-1);
  assert.equal(result.body, 'Continuing on Linux with Build\n\n<attachment name="scope.txt">\nCheck UI\n</attachment>');
  assert.equal(result.attachments.length, 1);
  assert.deepEqual(await call("attachment", { id: result.attachments[0].id }), files[0]);
  assert.deepEqual(result.steps.map(s => s.detail), ["Linux", "Build\nscope.txt"]);
  assert.deepEqual(await call("questions", {}), []);
  await agent("disconnect");
  const form = await ask("claude");
  assert.ok(form.questions[0].multiple);
  await agent("answer", { id: form.id, answers: [{ selected: [0, 1], text: "" }] });
  assert.equal((await settle()).phase, "ready");
  assert.equal((await work()).at(-1).body, "Selected Linux, Windows");
  await agent("disconnect");
  const free = await ask("claude");
  await agent("answer", { id: free.id, answers: [{ selected: [], text: "", files }] });
  assert.equal((await settle()).phase, "ready");
  assert.match((await work()).at(-1).body, /Check UI/);
  await agent("disconnect");
  const cancelled = await ask("codex");
  await agent("cancel");
  await settle();
  await agent("answer", { id: cancelled.id, answers }, 409);
  assert.deepEqual(await call("questions", {}), []);
});

test("opted-in ACP peers continue work while a scoped question is open", { timeout: 15000 }, async t => {
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  for (const enabled of [false, true]) {
    const { work, agent, settle } = await agentHost(t, {
      BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), enabled ? "async-questions" : "ordinary"]),
    });
    await work();
    await work({ type: "add", name: "Parallel", folder: null, shared: false });
    await work({ type: "newChat", title: "Questions" });
    await agent("connect");
    assert.equal((await settle()).phase, "ready");
    await agent("prompt", { body: "Ask in parallel" });
    if (!enabled) {
      assert.equal((await settle()).phase, "ready");
      assert.match((await work()).at(-1).body, /Unsupported/);
      continue;
    }
    while (!(await work()).at(-1).body.includes("Independent work finished.")) await delay(25);
    const status = await agent("status");
    assert.equal(status.phase, "running");
    assert.ok(status.question.asynchronous);
    const submission = { id: status.question.id, answers: [{ selected: [], text: "Editor" }] };
    await agent("answer", submission);
    await agent("answer", submission, 409);
    assert.equal((await settle()).phase, "ready");
    const messages = await work();
    assert.equal(messages.length, 2);
    assert.match(messages[1].body, /Using Editor/);
    await agent("prompt", { body: "Ask in parallel" });
    let form;
    while (!(form = (await agent("status")).question)) await delay(25);
    await agent("cancel");
    await settle();
    await agent("answer", { ...submission, id: form.id }, 409);
  }
});

test("an ACP disconnect immediately after an answer retains its text and file once", { timeout: 15000 }, async t => {
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { work, agent, settle, call } = await agentHost(t, {
    BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), "async-questions", "exit-after-answer"]),
  });
  await work();
  await work({ type: "add", name: "Disconnect", folder: null, shared: false });
  await work({ type: "newChat", title: "Questions" });
  await agent("connect");
  assert.equal((await settle()).phase, "ready");
  await agent("prompt", { body: "Ask in parallel" });
  let form;
  while (!(form = (await agent("status")).question)) await delay(25);
  const file = { name: "scope.txt", mime: "text/plain", data: "Only this module" };
  await agent("answer", { id: form.id, answers: [{ selected: [], text: "Editor", files: [file] }] });
  assert.equal((await settle()).phase, "offline");
  const reply = (await work()).at(-1);
  assert.equal(reply.attachments.length, 1);
  assert.deepEqual(await call("attachment", { id: reply.attachments[0].id }), file);
  assert.ok(reply.steps.some(step => step.detail === "Editor\nscope.txt"));
});

test("project skills stay within their checkout and expose only display metadata", async t => {
  const { mkdir, writeFile, symlink } = await import("node:fs/promises");
  const { join, resolve, relative } = await import("node:path");
  const home = resolve("target");
  const { work, call } = await agentHost(t, { HOME: home, USERPROFILE: home });
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  const { projects: [{ folder }] } = await call("workspace", { action: { type: "load" } });
  const dir = join(folder, ".agents", "skills");
  for (const name of ["inspect", "hidden"]) {
    await mkdir(join(dir, name), { recursive: true });
    await writeFile(join(dir, name, "SKILL.md"), "---\ndescription: Check changes\n" +
      (name === "hidden" ? "user-invocable: false\n" : "") + "---\nPrivate instructions");
  }
  if (process.platform !== "win32") await symlink(join(dir, "inspect"), join(dir, "linked"));
  await call("skills", { folder: folder + "-stale" }, 409);
  assert.deepEqual(await call("skills", { folder }), { hasOverrides: false, items: [
    { name: "inspect", description: "Check changes", provider: null, path: ".agents/skills/inspect/SKILL.md",
      display: "~/" + relative(home, join(dir, "inspect", "SKILL.md")), everywhere: true, project: null, enabled: true },
  ] });
  await call("skills", { folder, project: -1 }, 409);
  for (const name of ["../inspect", "unknown", "hidden"]) {
    await call("skills", { folder, action: { type: "everywhere", name, enabled: false } }, 400);
  }
});

test("skill overrides follow projects and only affect Codex on connect", { timeout: 20000 }, async t => {
  const { mkdtemp, mkdir, writeFile, readFile, readdir } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  const dir = await mkdtemp(resolve("target/skills-"));
  const expectation = resolve(dir, "expect");
  await writeFile(expectation, "none");
  const { work, call, agent, settle, data, approval } = await agentHost(t, {
    SKILL_EXPECTATION: expectation, CODEX_HOME: dir,
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs")]),
  });
  await work();
  const add = async name => {
    await work({ type: "add", name, folder: null, shared: false });
    await work({ type: "newChat", title: name });
    const { project, chat, projects } = await call("workspace", { action: { type: "load" } });
    const folder = projects.find(p => p.id === project).folder;
    for (const root of [".agents", ".claude"]) {
      const path = resolve(folder, root, "skills/inspect");
      await mkdir(path, { recursive: true });
      await writeFile(resolve(path, "SKILL.md"), "Keep");
    }
    return { project, chat, folder };
  };
  const b = await add("B");
  const a = await add("A");
  const skills = (target, action) => call("skills", { ...target, action });
  const globalOff = { type: "everywhere", name: "inspect", enabled: false };
  const local = value => ({ type: "project", name: "inspect", value });
  await skills(a, globalOff);
  assert.deepEqual((await skills(a, local("on"))).items.map(s => s.enabled), [true, true]);
  assert.deepEqual((await skills(b)).items.map(s => s.enabled), [false, false]);
  const connect = async () => {
    await work();
    await agent("connect", { provider: "codex", access: "ask" });
    return settle();
  };
  const running = await connect();
  assert.equal(running.phase, "ready");
  await agent("prompt", { body: "Review" });
  const reset = await skills(a, { type: "reset" });
  assert.equal(reset.hasOverrides, false);
  assert.equal(reset.items[0].enabled, false);
  for (let i = 0; i < 2; i++) {
    const { id } = await approval();
    assert.equal((await agent("status")).session, running.session);
    await agent("decide", { id, allow: false });
  }
  assert.equal((await settle()).session, running.session);
  await agent("disconnect");
  await writeFile(expectation, "off");
  assert.equal((await connect()).phase, "ready");
  await agent("disconnect");
  await writeFile(expectation, "fail");
  assert.equal((await connect()).error, "skillListFailed");
  await skills(a, { ...globalOff, enabled: true });
  await writeFile(expectation, "none");
  assert.equal((await connect()).phase, "ready");
  await agent("disconnect");
  assert.equal((await skills(a, local("off"))).items[0].enabled, false);
  assert.equal((await skills(a, local("default"))).hasOverrides, false);
  assert.equal(await readFile(resolve(a.folder, ".agents/skills/inspect/SKILL.md"), "utf8"), "Keep");
  assert.deepEqual(await readdir(dir), ["expect"]);
  await skills(a, local("on"));
  await work();
  await work({ type: "removeProject" });
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"), { readOnly: true });
  t.after(() => db.close());
  for (const table of ["disabled_skills", "project_skills"]) assert.deepEqual(db.prepare("SELECT * FROM " + table).all(), []);
});

test("worktree conversations retain their checkout and leave the source untouched", { timeout: 30000 }, async t => {
  const { mkdtemp, mkdir, writeFile, readFile, rename } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const dir = await mkdtemp(resolve("target/worktrees-"));
  const source = resolve(dir, "repo");
  const folder = resolve(dir, "repo-worktrees", "feature", "one");
  const git = (...args) => execFileSync("git", args, { cwd: source, encoding: "utf8" }).trim();
  await mkdir(source);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Test");
  git("config", "commit.gpgsign", "false");
  await writeFile(resolve(source, "sample"), "base");
  git("add", "sample");
  git("commit", "-qm", "base");
  git("branch", "stable");
  await writeFile(resolve(source, "sample"), "latest");
  git("commit", "-qam", "latest");
  await writeFile(resolve(source, "sample"), "unsaved");
  await mkdir(resolve(source, ".agents/skills/inspect"), { recursive: true });
  await writeFile(resolve(source, ".agents/skills/inspect/SKILL.md"), "Keep");
  await writeFile(resolve(dir, "expected"), "off");
  const env = { BRAINCODE_DATA_DIR: resolve(dir, "data"),
    SKILL_EXPECTATION: resolve(dir, "expected"),
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs")]),
    BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs")]) };
  const first = await agentHost(t, env);
  await first.work();
  await first.work({ type: "add", name: "Repo", folder: source, shared: false });
  await first.work({ type: "newChat", title: "Shared" });
  const load = { type: "load" };
  const original = await first.call("workspace", { action: load });
  await first.call("skills", { folder: source, action: { type: "project", name: "inspect", value: "off" } });
  const options = await first.call("worktrees", { folder: source });
  assert.equal(options.current, "main");
  assert.deepEqual(options.branches, ["main", "stable"]);
  const create = branch => ({ type: "newChat", title: "Separate", checkout: { kind: "new", base: "stable", branch } });
  await mkdir(resolve(dir, "repo-worktrees", "busy"), { recursive: true });
  for (const branch of ["main", "../escape", "busy", "bad..name"]) {
    assert.equal(await first.call("workspace", { action: create(branch) }, 409), "worktree");
  }
  await first.work(create("feature/one"));
  const saved = await first.call("workspace", { action: load });
  assert.equal(saved.chats.length, 2);
  assert.equal(saved.chats[0].folder, folder);
  assert.equal(saved.projects[0].folder, source);
  assert.equal(await readFile(resolve(folder, "sample"), "utf8"), "base");
  assert.equal(await readFile(resolve(source, "sample"), "utf8"), "unsaved");
  assert.equal(git("branch", "--show-current"), "main");
  await first.call("git", { folder: source, revision: undefined }, 409);
  assert.equal((await first.call("files", { folder, path: "sample", hidden: false })).text, "base");
  await first.call("files", { folder, chat: original.chat, path: "sample", hidden: false }, 409);
  const names = async query => (await first.call("files", { folder, path: "", hidden: false, query, names: true })).entries.map(item => item.path);
  assert.deepEqual([await names("SAM"), await names("base"), await names("sam zz")], [["sample"], [], []]);
  await first.call("draft", { folder, version: 0, body: "Local", files: [] });
  await first.agent("connect");
  assert.equal((await first.settle()).phase, "ready");
  const shell = process.platform === "win32" ? "cmd" : "sh";
  const tab = await first.call("terminal", { action: { type: "open", shell, folder } });
  assert.deepEqual((await first.call("terminal", { chat: original.chat, action: { type: "list" } })).tabs, []);
  assert.equal(await first.call("workspace", { action: { type: "removeChat" } }, 409), "terminalOpen");
  await first.call("terminal", { action: { type: "close", id: tab.id } });
  await first.call("workspace", { action: create("feature/one") }, 409);
  assert.equal((await first.agent("status")).phase, "ready");
  await first.agent("disconnect");
  first.stop();
  const second = await agentHost(t, env);
  await second.work(load, { project: saved.project, chat: saved.chat });
  await second.agent("connect", { provider: "codex", access: "read" });
  assert.equal((await second.settle()).phase, "ready");
  await second.agent("disconnect");
  assert.equal((await second.call("draft", { folder })).body, "Local");
  assert.equal((await second.call("git", { folder, revision: undefined })).branch, "feature/one");
  assert.deepEqual((await second.call("worktrees", { folder: source })).folders, [folder]);
  await second.work({ type: "newChat", title: "Reuse", parent: saved.chat, checkout: { kind: "existing", folder } });
  const child = (await second.call("workspace", { action: load })).chats[0];
  assert.equal(child.folder, folder);
  assert.equal(child.parent, saved.chat);
  assert.equal((await second.call("files", { folder, path: "sample", hidden: false })).text, "base");
  await second.call("files", { folder: source, path: "sample", hidden: false }, 409);
  await second.work({ type: "removeChat" });
  await rename(folder, folder + "-moved");
  const missing = await second.call("workspace", { action: load, chat: saved.chat });
  assert.equal(missing.available, false);
  assert.equal(missing.chats[0].folder, folder);
});

test("parallel subagents keep questions, results and cancellation scoped", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { work, call, agent } = await agentHost(t, {
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "questions"]),
  });
  const load = { type: "load" };
  await work();
  await work({ type: "add", name: "Reviews", folder: null, shared: false });
  await work({ type: "newChat", title: "Parent" });
  const { chat: parent } = await call("workspace", { action: load });
  const ids = [];
  for (const title of ["Linux", "Windows"]) {
    await work({ type: "newChat", title, parent }, { chat: parent });
    const { chat, chats } = await call("workspace", { action: load });
    ids.push(chat);
    assert.equal(chats.find(c => c.id === chat).parent, parent);
    await call("workspace", { action: { type: "newChat", title, parent: chat } }, 400);
    await agent("connect", { provider: "codex", access: "edit" }, 400);
    await agent("connect", { provider: "acp", access: "read" }, 400);
    await agent("connect", { provider: "codex", access: "read" });
  }
  for (const chat of ids) {
    while ((await agent("status", { chat })).phase === "connecting") await delay(25);
    await work(load, { chat });
    await agent("prompt", { access: "ask", body: "Review" }, 400);
    await agent("prompt", { access: "read", body: "Review" });
  }
  const children = async () => (await agent("status", { chat: parent })).children;
  let rows;
  while (!(rows = await children()).every(c => c.question)) await delay(25);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => row.id), [...ids].reverse());
  assert.ok(rows.every(row => row.seconds === null && row.ended === null));
  await agent("disconnect", { chat: rows[0].id, idle_only: true }, 409);
  await work(load, { chat: parent });
  await call("workspace", { action: { type: "archiveChat", value: true } }, 409);
  const answers = [{ selected: [0], text: "" }, { selected: [], text: "Build" }];
  await agent("answer", { chat: rows[0].id, id: rows[0].question.id, answers });
  while ((rows = await children())[0].phase === "running") await delay(25);
  assert.equal(rows[0].result, "Continuing on Linux with Build");
  assert.ok(Number.isInteger(rows[0].seconds) && rows[0].seconds >= 0 && rows[0].ended > 0);
  assert.ok(rows[1].question);
  await agent("cancel");
  while ((rows = await children())[1].phase === "running") await delay(25);
  assert.equal(rows[1].phase, "cancelled");
  assert.equal(rows[0].phase, "complete");
  assert.deepEqual(await work(), []);
});

test("GitHub creation rechecks the published commit and sends only the approved fields", {
  skip: process.platform === "win32" && "Uses a POSIX fixture executable",
}, async t => {
  const { mkdtemp, writeFile, readFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const root = await mkdtemp(resolve("target/pr-test-"));
  const folder = resolve(root, "repo");
  const git = (...args) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" }).trim();
  execFileSync("git", ["init", "-q", "-b", "feat/one", folder]);
  git("remote", "add", "origin", "https://github.com/demo/example.git");
  git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false",
    "commit", "--allow-empty", "-m", "Feature");
  const oid = git("rev-parse", "HEAD");
  const log = resolve(root, "published");
  const remote = resolve(root, "remote");
  await writeFile(remote, oid);
  await writeFile(resolve(root, "gh"), `#!/usr/bin/env node
    import fs from "node:fs";
    const input = JSON.parse(fs.readFileSync(0, "utf8"));
    if (process.argv.includes("graphql") && input.variables.head === "refs/heads/feat/one") {
      const ref = { target: { oid: fs.readFileSync(process.env.REMOTE_OID, "utf8") } };
      console.log(JSON.stringify({ data: { repository: { defaultBranchRef: { name: "stable" }, ref } } }));
    } else if (process.argv.includes("repos/demo/example/pulls")) {
      fs.appendFileSync(process.env.PR_LOG, JSON.stringify(input) + "\\n");
      console.log('{"number":42}');
    } else process.exit(1);
  `, { mode: 0o755 });
  const { work, call } = await agentHost(t, {
    PATH: root + ":" + process.env.PATH, REMOTE_OID: remote, PR_LOG: log,
  });
  await work();
  await work({ type: "add", name: "Repo", folder, shared: false });
  const location = { folder, repo: "demo/example" };
  const options = await call("github/source", location);
  assert.deepEqual(options, { source: { head: "feat/one", oid }, base: "stable" });
  const fields = { title: "--help", body: "Örnek\n@file", base: "release", draft: true };
  const input = { ...location, source: options.source, ...fields, confirmed: true };
  await writeFile(remote, "b".repeat(40));
  await call("github/create", input, 409);
  await writeFile(remote, oid);
  git("branch", "-m", "other");
  await call("github/create", input, 409);
  git("branch", "-m", "feat/one");
  assert.equal(await call("github/create", input), 42);
  assert.deepEqual(JSON.parse(await readFile(log, "utf8")), { head: "feat/one", ...fields });
});

test("Brain memory stays opt-in, protects notes and keeps code outside", { timeout: 20000 }, async t => {
  const { access, mkdtemp, mkdir, readFile, rm, writeFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const root = await mkdtemp(resolve("target/brain-test-"));
  const vault = resolve(root, "vault");
  const apart = resolve(root, "apart");
  await mkdir(vault);
  await mkdir(apart);
  await mkdir(resolve(vault, "Projects"));
  await writeFile(resolve(vault, "Projects/apart.md"), "old");
  await writeFile(resolve(vault, "beyin.py"), `import hashlib, json, pathlib, sys
args = sys.argv[1:]
digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest() if p.exists() else None
if args == ["--version"]:
    print("Beyin 9.9.9")
elif args[0] == "note-read":
    p = pathlib.Path(args[1])
    print(json.dumps({"exists": p.exists(), "sha256": digest(p), "content": p.read_text("utf-8") if p.exists() else None}))
elif args[0] == "context":
    print(json.dumps({"records": [{"source": s, "text": args[-1]} for s in ("Projects/apart.md", "AGENTS.md", "../x.md")]}))
elif args[0] == "note-edit":
    req = json.load(sys.stdin)
    p = pathlib.Path(req["source"])
    if digest(p) != req["expected_sha256"]:
        sys.exit(1)
    p.write_text(req["content"] if "content" in req else req["edits"][0]["new"], "utf-8")
    print(json.dumps({"sha256": digest(p)}))
`);
  const fixture = name => JSON.stringify([process.execPath, resolve("scripts/fixture-" + name + ".mjs")]);
  const { data, work, agent, settle, call } = await agentHost(t, {
    BRAINCODE_CLAUDE: fixture("claude"), BRAINCODE_CODEX: fixture("codex"),
    BRAINCODE_ANTIGRAVITY: fixture("agent"), BRAINCODE_COPILOT: fixture("agent"),
  });
  const brain = (action, input = {}, status) => call("brain", { action, vault, ...input }, status);
  assert.deepEqual(await brain("status"), { vault: null, moved: [] });
  await brain("read", { vault: null, path: "Projects/apart.md" }, 403);
  await brain("connect", { vault: null, folder: apart }, 400);
  const linked = await brain("connect", { vault: null, folder: vault });
  assert.equal(linked.version, "9.9.9");
  assert.equal(linked.vault, vault);
  assert.equal((await brain("project", { slug: "apart" })).path, "Projects/apart.md");
  assert.deepEqual((await brain("search", { query: "--plan" })).rows, [{ path: "Projects/apart.md", text: "--plan" }]);
  const note = await brain("read", { path: "Projects/apart.md" });
  assert.equal(note.content, "old");
  const edit = { path: "Projects/apart.md", expected: note.sha, original: "old", content: "yeni" };
  await brain("save", edit);
  assert.equal(await readFile(resolve(vault, "Projects/apart.md"), "utf8"), "yeni");
  await brain("save", edit, 500);
  for (const path of ["AGENTS.md", "../x.md", "beyin.py", ".git/x.md"]) {
    await brain("save", { path, expected: null, original: null, content: "x" }, 400);
  }
  await work();
  await work({ type: "add", name: "Outer", folder: root, shared: false });
  await work({ type: "newChat", title: "Outer" });
  await agent("connect", { provider: "claude" }, 403);
  await work({ type: "add", name: "Apart", folder: apart, shared: false });
  await work({ type: "newChat", title: "Apart" });
  await call("mcp", { type: "save", folder: apart, confirmed: false, edit: false, hidden: [], config: { name: "outside", command: process.execPath } });
  await call("mcp", { type: "set", folder: apart, action: { type: "everywhere", name: "outside", enabled: true } });
  await agent("connect", { provider: "claude" });
  assert.equal((await settle()).phase, "ready");
  for (const [provider, left] of [["claude", "app"], ["codex", "stray.bin"], ["antigravity", "stray.bin"], ["copilot", "stray.bin"]]) {
    await work({ type: "add", name: provider, folder: vault, shared: true });
    await work({ type: "newChat", title: provider });
    await agent("connect", { provider, access: "edit" });
    assert.equal((await settle()).phase, "ready");
    await work();
    await agent("prompt", { body: "notes", access: "edit" });
    // The fixture asks for a note, "make test" and a.txt. No answer is needed for any of them.
    assert.equal((await settle()).phase, "ready", provider);
    const messages = await work();
    assert.equal(messages.at(-2).body, "notes");
    const { body, steps } = messages.at(-1);
    assert.match(body, /accept,decline,decline$/, provider);
    assert.deepEqual(steps.map(step => step.status), ["done", "blocked", "blocked", "moved"], provider);
    assert.equal(steps.at(-1).title, left);
    await assert.rejects(access(resolve(vault, left)));
    await access(steps.at(-1).detail);
  }
  const { moved } = await brain("status");
  assert.deepEqual(moved.map(item => item.path), ["stray.bin", "stray.bin", "stray.bin", "app"]);
  const restore = (item, status) => brain("restore", { id: item.id, owner: item.chat, reply: item.reply }, status);
  assert.equal(await restore({ ...moved[0], chat: moved[1].chat }, 409), "stale");
  assert.equal(await restore({ ...moved[0], reply: moved[1].reply }, 409), "stale");
  assert.equal((await restore(moved.at(-1))).moved.length, 3);
  assert.equal(await readFile(resolve(vault, "app/package.json"), "utf8"), "{}");
  await brain("restore", { id: moved.at(-1).id }, 409);
  const choose = (folder, ids, status) => brain("destination", { folder, ids }, status);
  for (const path of [resolve(vault, "new"), resolve(data, "new"), root]) {
    await choose(path, [moved[0].id], 403);
  }
  const external = resolve(root, "code");
  await choose(external, [moved[1].id], 409);
  await assert.rejects(access(external));
  assert.equal((await choose(external + "/", [])).destination, external);
  await writeFile(resolve(external, "stray.bin"), "keep");
  const [sent] = (await choose(external, [moved[0].id])).moved;
  assert.equal(sent.target, resolve(external, "stray.bin-2"));
  assert.equal(sent.forwarded, true);
  assert.equal((await brain("status")).destination, external);
  await choose(null, []);
  await writeFile(moved[0].target, "replacement");
  await writeFile(resolve(vault, "stray.bin"), "occupied");
  assert.equal(await restore(sent, 409), "duplicate");
  assert.equal(await readFile(resolve(vault, "stray.bin"), "utf8"), "occupied");
  const { rename } = await import("node:fs/promises");
  await rename(resolve(vault, "stray.bin"), resolve(root, "occupied"));
  await restore(sent);
  assert.equal(await readFile(resolve(vault, "stray.bin"), "utf8"), "x");
  assert.equal(await readFile(moved[0].target, "utf8"), "replacement");
  assert.equal(await readFile(resolve(external, "stray.bin"), "utf8"), "keep");
  await assert.rejects(access(sent.target));
  await restore(sent, 409);
  await work();
  await agent("prompt", { body: "watch notes", access: "edit" });
  await mkdir(resolve(vault, "receipts"), { recursive: true });
  const kept = ["receipts/abc.md.private-1.json", "photo.png", "paper.PDF"];
  for (const path of kept) await writeFile(resolve(vault, path), "original");
  const { setTimeout: delay } = await import("node:timers/promises");
  let held;
  const limit = Date.now() + 10000;
  while (!(held = (await brain("status")).moved.find(m => m.path === "during.bin"))) {
    assert.ok(Date.now() < limit, "during.bin was not moved: " + JSON.stringify(await agent("status")));
    await delay(50);
  }
  assert.equal((await agent("status")).phase, "running");
  for (const path of kept) assert.equal(await readFile(resolve(vault, path), "utf8"), "original");
  assert.equal(await restore(held, 409), "running");
  await writeFile(resolve(vault, "during.bin"), "second");
  await agent("cancel");
  await settle();
  for (const path of kept) assert.equal(await readFile(resolve(vault, path), "utf8"), "original");
  const runs = (await brain("status")).moved.filter(m => m.reply === held.reply);
  assert.equal(runs.length, 2);
  assert.deepEqual(await Promise.all(runs.map(m => readFile(m.target, "utf8"))), ["second", "first"]);
  const last = (await work()).at(-1);
  assert.equal(last.id, held.reply);
  assert.equal(last.steps.filter(s => s.status === "moved").length, 2);
  await rm(moved[1].target);
  assert.equal((await brain("status")).moved.length, 3);
  assert.equal((await brain("disconnect")).vault, null);
});

test("database upgrades require a readable snapshot and reject newer stores", async t => {
  const { resolve } = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  const { readdir, rename, writeFile } = await import("node:fs/promises");
  const { data, work, call } = await agentHost(t);
  const backups = resolve(data, "backups");
  const load = { action: { type: "load" } };
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Keep me" });
  await assert.rejects(readdir(backups), { code: "ENOENT" });
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  t.after(() => db.close());
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
  const version = db.prepare("PRAGMA user_version").get().user_version;
  db.exec(`PRAGMA user_version=${version + 1}`);
  assert.equal(await call("workspace", load, 500), "newerDatabase");
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, version + 1);

  await writeFile(backups, "blocked");
  db.exec("DROP TABLE schedule_runs; DROP TABLE schedules; PRAGMA user_version=16");
  assert.equal(await call("workspace", load, 500), "backupFailed");
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 16);
  await rename(backups, resolve(data, "unblocked"));
  await Promise.all([call("workspace", load), call("workspace", load)]);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, version);
  const files = await readdir(backups);
  assert.equal(files.length, 1);
  assert.match(files[0], /^workspace-v16-[a-f0-9]+[.]sqlite3$/);
  const copy = new DatabaseSync(resolve(backups, files[0]), { readOnly: true });
  t.after(() => copy.close());
  assert.equal(copy.prepare("PRAGMA user_version").get().user_version, 16);
  assert.equal(copy.prepare("SELECT title FROM chats").get().title, "Keep me");
  assert.equal(copy.prepare("SELECT name FROM sqlite_schema WHERE name='schedules'").get(), undefined);

  db.exec("DROP TRIGGER profile_selection_changed; DROP TABLE selection_versions; DROP TABLE profile_fallbacks; PRAGMA user_version=21");
  await call("workspace", load);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, version);
  assert.equal(db.prepare("SELECT count(*) AS n FROM profile_fallbacks").get().n, 0);
  assert.ok((await readdir(backups)).some(file => file.startsWith("workspace-v21-")));

  db.exec(`INSERT INTO followups(chat,folder,batch,provider,model,effort,access,body,files,file_count,profile,position)
    SELECT id,(SELECT folder FROM projects WHERE id=project),-1,'codex','small',NULL,'"ask"','Legacy','[]',0,'codex',1 FROM chats LIMIT 1;
    ALTER TABLE followups DROP COLUMN plan; PRAGMA user_version=22`);
  await call("workspace", load);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, version);
  assert.deepEqual(
    { ...db.prepare("SELECT body,profile,model,access,plan FROM followups").get() },
    { body: "Legacy", profile: "codex", model: "small", access: '"ask"', plan: 0 },
  );
  assert.ok((await readdir(backups)).some(file => file.startsWith("workspace-v22-")));
  db.exec("DROP TABLE session_boundaries; PRAGMA user_version=23");
  assert.deepEqual((await call("workspace", load)).boundaries, []);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, version);
  assert.ok((await readdir(backups)).some(file => file.startsWith("workspace-v23-")));
  db.exec("DROP TABLE objectives; DROP TABLE message_objectives; ALTER TABLE followups DROP COLUMN objective; PRAGMA user_version=24");
  assert.equal((await call("workspace", load)).objective, null);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 36);
  const file = (await readdir(backups)).find(file => file.startsWith("workspace-v24-"));
  const prior = new DatabaseSync(resolve(backups, file), { readOnly: true });
  t.after(() => prior.close());
  assert.equal(prior.prepare("PRAGMA quick_check").get().quick_check, "ok");
  assert.equal(prior.prepare("PRAGMA user_version").get().user_version, 24);
  assert.equal(prior.prepare("SELECT body FROM followups").get().body, "Legacy");
  assert.equal(db.prepare("SELECT objective FROM followups").get().objective, null);
  db.exec("DROP TABLE comparison_runs; DROP TABLE comparisons; PRAGMA user_version=25");
  await call("workspace", load);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 36);
  const backup25 = (await readdir(backups)).find(file => file.startsWith("workspace-v25-"));
  const before = new DatabaseSync(resolve(backups, backup25), { readOnly: true });
  t.after(() => before.close());
  assert.equal(before.prepare("PRAGMA quick_check").get().quick_check, "ok");
  assert.equal(before.prepare("PRAGMA user_version").get().user_version, 25);
  assert.equal(before.prepare("SELECT body FROM followups").get().body, "Legacy");
  db.exec("DROP TABLE disabled_skills; DROP TABLE project_skills; PRAGMA user_version=26");
  await call("workspace", load);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 36);
  assert.equal(db.prepare("SELECT body FROM followups").get().body, "Legacy");
  const backup26 = (await readdir(backups)).find(file => file.startsWith("workspace-v26-"));
  const snapshot = new DatabaseSync(resolve(backups, backup26), { readOnly: true });
  t.after(() => snapshot.close());
  assert.equal(snapshot.prepare("PRAGMA quick_check").get().quick_check, "ok");
  assert.equal(snapshot.prepare("PRAGMA user_version").get().user_version, 26);
  assert.equal(snapshot.prepare("SELECT body FROM followups").get().body, "Legacy");
  db.exec("DROP TABLE phone_access; PRAGMA user_version=27");
  await call("workspace", load);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 36);
  assert.equal(db.prepare("SELECT enabled FROM phone_access").get().enabled, 0);
  const backup27 = (await readdir(backups)).find(file => file.startsWith("workspace-v27-"));
  const saved = new DatabaseSync(resolve(backups, backup27), { readOnly: true });
  t.after(() => saved.close());
  assert.equal(saved.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(saved.prepare("PRAGMA user_version").get().user_version, 27);
  db.exec(`DROP TABLE device_sends; DROP TABLE last_agent; ALTER TABLE device_grants DROP COLUMN manageable;
    INSERT INTO device_grants(id,name,verifier,pending,readable,updated,expires)
      VALUES('old','Reader',randomblob(32),0,1,unixepoch(),unixepoch()+600);
    PRAGMA user_version=28`);
  await call("workspace", load);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 36);
  assert.equal(db.prepare("SELECT manageable FROM device_grants WHERE readable=1").get().manageable, 0);
  const old = new DatabaseSync(resolve(backups, (await readdir(backups)).find(f => f.startsWith("workspace-v28-"))), { readOnly: true });
  t.after(() => old.close());
  assert.equal(old.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(old.prepare("PRAGMA user_version").get().user_version, 28);
  db.exec("DROP TABLE chat_activity; PRAGMA user_version=29");
  await call("workspace", load);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 36);
  const v29 = new DatabaseSync(resolve(backups, (await readdir(backups)).find(f => f.startsWith("workspace-v29-"))), { readOnly: true });
  t.after(() => v29.close());
  assert.equal(v29.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.equal(v29.prepare("PRAGMA user_version").get().user_version, 29);
  db.exec("DROP TABLE shelf; DROP TABLE actions; PRAGMA user_version=30");
  await call("workspace", load);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 36);
  assert.ok((await readdir(backups)).some(file => file.startsWith("workspace-v30-")));
  db.exec("DROP TRIGGER idle_new; DROP TABLE idle_since; DROP TABLE idle_policy; PRAGMA user_version=33");
  await call("workspace", load);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 36);
  assert.equal(db.prepare("SELECT days FROM idle_policy").get().days, 0);
  assert.ok((await readdir(backups)).some(file => file.startsWith("workspace-v33-")));
  assert.equal(old.prepare("SELECT readable FROM device_grants WHERE id='old'").get().readable, 1);
  assert.equal(saved.prepare("SELECT body FROM followups").get().body, "Legacy");
  assert.equal(db.prepare("SELECT body FROM followups").get().body, "Legacy");
});

test("scheduled messages run once when due, never catch up and stop with their target", { timeout: 60000 }, async t => {
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { DatabaseSync } = await import("node:sqlite");
  const acp = { BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs")]) };
  const { data, work, agent, call } = await agentHost(t, acp);
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Fixed" });
  const { project, chat: fixed } = await call("workspace", { action: { type: "load" } });
  // The host reads the clock, so entries become due by moving their stored time.
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  t.after(() => db.close());
  db.exec("PRAGMA busy_timeout=5000");
  const late = (id, seconds) => db.prepare("UPDATE schedules SET next=unixepoch()-? WHERE id=?").run(seconds, id);
  const schedules = (type = "list", args = {}, status = 200) => call("schedules", { type, ...args }, status);
  const plan = { name: "Report", project, chat: null, body: "Hello", provider: "acp", model: "large", access: "read",
    days: 127, time: "09:00", enabled: true };
  const save = (change = {}, entry = null, status = 200) => schedules("save", { entry, plan: { ...plan, ...change } }, status);
  const find = async id => (await schedules()).find(item => item.id === id);
  async function until(id, status) {
    for (;;) {
      const item = await find(id);
      if (item.runs[0]?.status === status) return item;
      if (item.runs[0] && !["starting", "running", status].includes(item.runs[0].status)) assert.fail(JSON.stringify(item.runs));
      await delay(50);
    }
  }
  const messages = async chat => (await call("workspace", { chat, action: { type: "load" } })).messages;

  for (const change of [{ days: 0, time: "2020-01-01T09:00" }, { time: "9:00" }, { body: " " }, { name: "" }]) {
    assert.equal(await save(change, null, 400), "invalid");
  }
  await save({ project: 999 }, null, 409);
  let [report] = await save();
  assert.ok(report.next > Date.now() / 1000 && report.next <= Date.now() / 1000 + 90000);
  assert.equal(new Date(report.next * 1000).getHours(), 9);

  late(report.id, 5);
  const [fresh] = (await until(report.id, "complete")).runs;
  assert.notEqual(fresh.chat, fixed);
  assert.deepEqual((await messages(fresh.chat)).map(m => m.body), ["Hello", "Turn 1 (large) ✓"]);
  report = await find(report.id);
  assert.equal(report.runs.length, 1);
  assert.ok(report.enabled && report.next > Date.now() / 1000);

  late(report.id, 3600);
  while ((report = await find(report.id)).runs[0].status !== "missed") await delay(50);
  assert.equal(report.runs.length, 2);
  assert.equal(report.runs[0].chat, null);
  assert.ok(report.next > Date.now() / 1000);

  const tomorrow = new Date(Date.now() + 864e5).toLocaleDateString("sv") + "T09:00";
  const once = (await save({ name: "Once", chat: fixed, model: null, body: "wait", days: 0, time: tomorrow })).find(item => item.name === "Once");
  late(once.id, 5);
  let active = await until(once.id, "running");
  assert.deepEqual([active.enabled, active.next, active.runs[0].chat], [false, null, fixed]);
  const entry = [once.id, once.version];
  assert.equal(await schedules("run", { entry }, 409), "running");
  db.prepare("UPDATE schedules SET next=unixepoch()-5,enabled=1 WHERE id=?").run(once.id);
  while ((active = await find(once.id)).runs.length < 2) await delay(50);
  assert.deepEqual(active.runs.map(run => run.status), ["busy", "running"]);
  assert.equal((await messages(fixed)).length, 2);
  await agent("cancel", { chat: fixed });
  while ((await find(once.id)).runs[1].status === "running") await delay(50);
  assert.equal((await find(once.id)).runs[1].status, "cancelled");

  await save({ name: "Once", chat: fixed, model: "bogus", body: "Again" }, entry);
  assert.equal(await save({}, entry, 409), "stale");
  let version = once.version + 1;
  await schedules("run", { entry: [once.id, version] });
  while ((await find(once.id)).runs[0].status !== "modelUnavailable") await delay(50);
  assert.equal((await messages(fixed)).length, 2);

  // The user's connected session keeps its settings. A supervised run asks and is flagged in the sidebar.
  await save({ name: "Once", chat: fixed, model: null, body: "work", access: "ask" }, [once.id, version++]);
  await schedules("run", { entry: [once.id, version] });
  while ((await find(once.id)).runs[0].status !== "session") await delay(50);
  await agent("disconnect", { chat: fixed });
  await schedules("run", { entry: [once.id, version] });
  while ((await find(once.id)).runs[0].status !== "waiting") await delay(50);
  assert.deepEqual(await call("questions", {}), [fixed]);
  for (;;) {
    const state = await agent("status", { chat: fixed });
    if (state.phase === "ready") break;
    for (const approval of state.approvals) await agent("decide", { chat: fixed, id: approval.id, allow: false });
    await delay(25);
  }
  await until(once.id, "complete");

  await schedules("enable", { entry: [once.id, version++], value: false });
  assert.deepEqual([(await find(once.id)).enabled, (await find(once.id)).next], [false, null]);
  await schedules("enable", { entry: [once.id, version++], value: true });
  assert.ok((await find(once.id)).next);
  await work({ type: "load" }, { chat: fixed });
  await work({ type: "archiveChat", value: true }, { chat: fixed });
  await schedules("run", { entry: [once.id, version] });
  while ((await find(once.id)).runs[0].status !== "archived") await delay(50);
  await work({ type: "archiveChat", value: false }, { chat: fixed });
  await work({ type: "removeChat" }, { chat: fixed });
  assert.equal(await find(once.id), undefined);

  const count = async () => (await call("workspace", { action: { type: "load" } })).chats.length;
  const before = await count();
  await save({ provider: "acp", model: "bogus" }, [report.id, report.version]);
  await schedules("run", { entry: [report.id, report.version + 1] });
  while ((await find(report.id)).runs[0].status !== "modelUnavailable") await delay(50);
  while (await count() !== before) await delay(25);
  await schedules("remove", { entry: [report.id, report.version + 1] });
  assert.deepEqual(await schedules(), []);
  assert.equal((await messages(fresh.chat)).length, 2);
});

test("a lost approval preserves the partial reply, draft and queue without a second submission", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const fixture = { BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), "recover"]) };
  const first = await agentHost(t, fixture);
  await first.work();
  await first.work({ type: "add", name: "Demo", folder: first.data, shared: false });
  await first.work({ type: "newChat", title: "Recover" });
  const { project, chat } = await first.call("workspace", { action: { type: "load" } });
  const files = [{ name: "keep.txt", mime: "text/plain", data: "Keep this" }];
  await first.agent("connect", { access: "ask" });
  await first.settle();
  await first.agent("prompt", { body: "work" });
  while (!(await first.agent("status")).approvals.length || !(await first.work()).at(-1).body) await delay(25);
  const { queue } = await first.agent("enqueue", { body: "Later", files });
  await first.call("draft", { folder: first.data, body: "Unsent", files, version: 0 });
  const env = { ...fixture, BRAINCODE_DATA_DIR: first.data };
  const peer = await agentHost(t, env);
  const load = host => host.work({ type: "load" }, { project, chat });
  const live = await load(peer);
  assert.equal(live.at(-1).status, "running");
  await first.crash();
  const next = await agentHost(t, env);
  const history = await load(next);
  assert.deepEqual(history.map(m => m.body), ["work", live.at(-1).body]);
  assert.equal(history.at(-1).status, "interrupted");
  const state = await next.agent("status");
  assert.equal(state.phase, "offline");
  assert.deepEqual(state.approvals, []);
  assert.deepEqual(state.queue, queue);
  assert.deepEqual(await next.call("draft", { folder: first.data }), { body: "Unsent", files, version: 1 });
  assert.deepEqual(await load(peer), history);
});

for (const mode of ["recover", "reject-load"]) {
  test("read-only ACP recovery never replays a prompt: " + mode, { timeout: 20000 }, async t => {
    const { resolve } = await import("node:path");
    const { readFile } = await import("node:fs/promises");
    const { setTimeout: delay } = await import("node:timers/promises");
    const env = { BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), mode]) };
    const first = await agentHost(t, env);
    await first.work();
    await first.work({ type: "add", name: "Demo", folder: null, shared: false });
    await first.work({ type: "newChat", title: "Read only" });
    const { project, chat, projects } = await first.call("workspace", { action: { type: "load" } });
    await first.agent("connect", { access: "read" });
    await first.settle();
    await first.agent("prompt", { body: "wait" });
    while (!(await first.work()).at(-1).body) await delay(25);
    await first.crash();
    const restart = async () => {
      const host = await agentHost(t, { ...env, BRAINCODE_DATA_DIR: first.data });
      const history = await host.work({ type: "load" }, { project, chat });
      assert.deepEqual(history.map(m => m.body), ["wait", "Turn 1 (small) "]);
      assert.equal(history.at(-1).status, "interrupted");
      return host;
    };
    const next = await restart();
    assert.equal((await next.settle()).phase, mode === "recover" ? "ready" : "offline");
    await next.crash();
    assert.equal((await (await restart()).settle()).phase, "offline");
    const calls = (await readFile(resolve(projects[0].folder, "calls.log"), "utf8")).trim().split("\n");
    assert.deepEqual(calls, ["initialize", "session/new", "session/prompt",
      ...Array(mode === "recover" ? 1 : 3).fill(["initialize", "session/load"]).flat()]);
  });
}

test("a prepared update blocks connection, queue resume and manual and automatic schedule starts", { timeout: 15000 }, async t => {
  const { resolve } = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { data, agent, call, work, settle } = await agentHost(t, {
    BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs")]),
  });
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Queue" });
  const { project, chat } = await call("workspace", { action: { type: "load" } });
  await agent("connect");
  await settle();
  await agent("prompt", { body: "wait" });
  const { queue } = await agent("enqueue", { body: "Held" });
  await agent("cancel");
  await settle();
  const before = await work();
  const [entry] = await call("schedules", { type: "save", plan: {
    name: "Daily", project, chat, body: "Never send", provider: "acp", access: "read",
    days: 127, time: "09:00", enabled: true,
  } });
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  t.after(() => db.close());
  db.exec(`PRAGMA busy_timeout=5000;
    CREATE TABLE update_trial(id,previous,target,backup,state,digest,schema_version);
    INSERT INTO update_trial VALUES(1,'0.1.0','2.0.0','fixture','pending',NULL,17);
    UPDATE schedules SET next=unixepoch();`);
  assert.equal(await agent("connect", {}, 409), "running");
  assert.equal(await agent("resume", { id: queue[0].id }, 409), "running");
  assert.equal(await call("schedules", { type: "run", entry: [entry.id, entry.version] }, 409), "running");
  while (!db.prepare("SELECT 1 FROM schedule_runs").get()) await delay(50);
  assert.deepEqual(db.prepare("SELECT status FROM schedule_runs").all().map(r => r.status), ["missed"]);
  assert.deepEqual((await agent("status")).queue, queue);
  assert.deepEqual(await work(), before);
});

test("partial replies survive immediate disconnect and malformed protocol frames are distinguished", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const { chmod, mkdtemp, writeFile } = await import("node:fs/promises");
  const env = { BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs")]) };
  const { work, agent, settle } = await agentHost(t, env);
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Partial" });
  await agent("connect");
  assert.equal((await settle()).phase, "ready");
  await agent("prompt", { body: "chunk-then-exit" });
  const dropped = await settle();
  assert.equal(dropped.phase, "offline");
  assert.equal(dropped.error, "disconnected");
  const afterDrop = (await work()).at(-1);
  assert.equal(afterDrop.status, "disconnected");
  assert.equal(afterDrop.body, "Last words before drop");

  await agent("connect");
  assert.equal((await settle()).phase, "ready");
  await agent("prompt", { body: "corrupt-json" });
  const corrupt = await settle();
  assert.equal(corrupt.phase, "offline");
  assert.equal(corrupt.error, "protocol");
  const afterCorrupt = (await work()).at(-1);
  assert.equal(afterCorrupt.status, "protocol");
  assert.equal(afterCorrupt.body, "Partial before garbage");

  if (process.platform !== "win32") {
    const dir = await mkdtemp(resolve("target/perm-test-"));
    const script = resolve(dir, "no-exec");
    await writeFile(script, "#!/bin/sh\necho ok\n");
    await chmod(script, 0o644);
    const blocked = await agentHost(t, { BRAINCODE_ACP: JSON.stringify([script]) });
    await blocked.work();
    await blocked.work({ type: "add", name: "Demo", folder: null, shared: false });
    await blocked.work({ type: "newChat", title: "Perm" });
    assert.equal((await blocked.agent("status")).acp, "permissionDenied");
  }
});

test("concurrent connects, switching during connect, late responses and multi-chat isolation stay safe", { timeout: 25000 }, async t => {
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const env = {
    BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), "slow-init"]),
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "session"]),
    BRAINCODE_CLAUDE: JSON.stringify([process.execPath, resolve("scripts/fixture-claude.mjs")]),
  };
  const { work, agent, settle, call } = await agentHost(t, env);
  await work();
  await work({ type: "add", name: "Race", folder: null, shared: false });
  await work({ type: "newChat", title: "Chat A" });
  const initial = await call("workspace", { action: { type: "load" } });
  const folder = initial.projects[0].folder;
  const chatA = initial.chat;
  await call("draft", { folder, body: "Keep my draft", files: [], version: 0 });

  // Start slow ACP connect, then test conflicting concurrent connect.
  const connecting = await agent("connect", { provider: "acp", access: "read" });
  assert.equal(connecting.phase, "connecting");
  assert.equal(await agent("connect", { provider: "codex", access: "read" }, 409), "running");
  // Idempotent duplicate connect for same provider+access succeeds without spawning a second session.
  assert.equal((await agent("connect", { provider: "acp", access: "read" })).provider, "acp");

  // Switch provider while slow ACP is still connecting; late ACP finish must not disturb Codex.
  const disconnected = await agent("disconnect");
  assert.equal(disconnected.phase, "offline");
  assert.equal(disconnected.provider, "acp");
  await agent("connect", { provider: "codex", access: "read" });
  const codexReady = await settle();
  assert.equal(codexReady.phase, "ready");
  assert.equal(codexReady.provider, "codex");
  await delay(450);
  const stillCodex = await agent("status");
  assert.equal(stillCodex.phase, "ready");
  assert.equal(stillCodex.provider, "codex");

  // Mismatched provider on prompt is rejected without sending or consuming draft.
  assert.equal(await agent("prompt", { provider: "claude", body: "Wrong provider" }, 409), "stale");
  assert.deepEqual(await work(), []);
  assert.equal((await call("draft", { folder })).body, "Keep my draft");

  // Second chat runs Claude independently without disturbing Chat A's Codex session.
  await work({ type: "newChat", title: "Chat B" });
  const chatB = (await call("workspace", { action: { type: "load" } })).chat;
  await agent("connect", { provider: "claude", access: "read" });
  assert.equal((await settle()).provider, "claude");
  await agent("prompt", { provider: "claude", body: "Hello B" });
  assert.equal((await settle()).phase, "ready");
  assert.equal((await work()).length, 2);

  await work({ type: "load" }, { chat: chatA });
  assert.equal((await agent("status")).provider, "codex");
  assert.equal((await work()).length, 0);
  assert.equal((await call("draft", { folder })).body, "Keep my draft");
  await agent("prompt", { provider: "codex", body: "Hello A" });
  assert.equal((await settle()).phase, "ready");
  assert.equal((await work()).length, 2);
  await work({ type: "load" }, { chat: chatB });
  assert.equal((await work()).length, 2);
});

test("adapters classify auth, network and model errors without leaking secrets or auto-picking unknown models", { timeout: 25000 }, async t => {
  const { resolve } = await import("node:path");
  for (const [mode, expected] of [["auth-rpc-error", "codexLogin"], ["network-error", "networkError"], ["empty-models", "modelUnavailable"]]) {
    const peer = await connectLocal(t, mode);
    const status = await peer.settle();
    assert.equal(status.phase, "offline");
    assert.equal(status.error, expected);
    assert.equal(JSON.stringify(status).includes("sk-12345"), false);
  }

  // Codex with no default model must not auto-pick the first listed model.
  const noDefCodex = await connectLocal(t, "no-default-model");
  const codexReady = await noDefCodex.settle();
  assert.equal(codexReady.phase, "ready");
  assert.equal(codexReady.models.current, null);
  assert.equal(codexReady.models.choices[0].images, false);
  assert.equal(codexReady.models.choices[1].images, true);
  assert.equal(await noDefCodex.agent("prompt", { body: "Need explicit model" }, 400), "modelRequired");
  assert.equal(await noDefCodex.agent("prompt", { model: "bogus", body: "Bad model" }, 400), "modelUnavailable");
  const png = { name: "pic.png", mime: "image/png", data: "iVBORw0KGgo=" };
  await noDefCodex.agent("prompt", { model: "economy", body: "No img", files: [png] }, 400);
  await noDefCodex.agent("prompt", { model: "flagship", body: "Explicit" });
  assert.equal((await noDefCodex.settle()).phase, "ready");

  const queued = await connectLocal(t, "no-default-model");
  await queued.settle();
  await queued.agent("prompt", { model: "economy", body: "wait" });
  await queued.agent("enqueue", { body: "No queued image", files: [png] }, 400);
  assert.equal((await queued.agent("status")).queue.length, 0);
  await queued.agent("cancel");
  await queued.settle();

  // Claude without "default" model requires explicit selection; empty list uses CLI default; auth expiry is classified.
  const claudeNoDef = await agentHost(t, {
    BRAINCODE_CLAUDE: JSON.stringify([process.execPath, resolve("scripts/fixture-claude.mjs"), "--mode", "no-default"]),
  });
  await claudeNoDef.work();
  await claudeNoDef.work({ type: "add", name: "Claude", folder: null, shared: false });
  await claudeNoDef.work({ type: "newChat", title: "Models" });
  await claudeNoDef.agent("connect", { provider: "claude", access: "read" });
  const cReady = await claudeNoDef.settle();
  assert.equal(cReady.phase, "ready");
  assert.equal(cReady.models.current, null);
  assert.equal(await claudeNoDef.agent("prompt", { body: "Pick first" }, 400), "modelRequired");
  await claudeNoDef.agent("prompt", { model: "sonnet", body: "AuthExpired" });
  const expired = await claudeNoDef.settle();
  assert.equal(expired.phase, "offline");
  assert.equal(expired.error, "subscriptionRequired");
  assert.equal(JSON.stringify(expired).includes("sk-ant-secret"), false);

  const claudeEmpty = await agentHost(t, {
    BRAINCODE_CLAUDE: JSON.stringify([process.execPath, resolve("scripts/fixture-claude.mjs"), "--mode", "empty-models"]),
  });
  await claudeEmpty.work();
  await claudeEmpty.work({ type: "add", name: "ClaudeEmpty", folder: null, shared: false });
  await claudeEmpty.work({ type: "newChat", title: "Empty" });
  await claudeEmpty.agent("connect", { provider: "claude", access: "read" });
  assert.equal((await claudeEmpty.settle()).phase, "ready");
  await claudeEmpty.agent("prompt", { body: "Uses CLI default" });
  assert.equal((await claudeEmpty.settle()).phase, "ready");

  // ACP auth error and no-default-model require explicit choice; Copilot without #plan refuses plan before prompt.
  const acpAuth = await agentHost(t, {
    BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), "auth-error"]),
    BRAINCODE_COPILOT: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), "no-plan"]),
  });
  await acpAuth.work();
  await acpAuth.work({ type: "add", name: "AcpErr", folder: null, shared: false });
  await acpAuth.work({ type: "newChat", title: "Auth" });
  await acpAuth.agent("connect", { provider: "acp", access: "read" });
  const authStatus = await acpAuth.settle();
  assert.equal(authStatus.phase, "offline");
  assert.equal(authStatus.error, "authRequired");
  assert.equal(JSON.stringify(authStatus).includes("secret-token-xyz"), false);
  await acpAuth.agent("connect", { provider: "copilot", access: "read" });
  const copilotNoPlan = await acpAuth.settle();
  assert.equal(copilotNoPlan.phase, "ready");
  assert.equal(copilotNoPlan.capabilities.plan, "unsupported");
  assert.equal(copilotNoPlan.capabilities.verifiedReadOnly, "supported");
  await acpAuth.agent("prompt", { plan: true, body: "Plan", access: "read" }, 400);
});

test("readiness reports unknown vs unsupported capabilities and rescans on demand", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const { chmod, mkdtemp, writeFile } = await import("node:fs/promises");
  const peer = (...args) => JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), ...args]);
  const { work, agent, settle } = await agentHost(t, {
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "session"]),
    BRAINCODE_ANTIGRAVITY: peer(),
    BRAINCODE_ACP: peer("async-questions"),
  });
  await work();
  await work({ type: "add", name: "Caps", folder: null, shared: false });
  await work({ type: "newChat", title: "Readiness" });

  // Offline status reports auth as unknown (no background provider spawning) and separates read-only guarantees.
  const offline = await agent("status");
  assert.equal(offline.providers.length, 5);
  const byId = status => Object.fromEntries(status.providers.map(p => [p.id, p]));
  const initial = byId(offline);
  assert.equal(initial.codex.install, "installed");
  assert.equal(initial.codex.auth, "unknown");
  assert.equal(initial.codex.capabilities.verifiedReadOnly, "supported");
  assert.equal(initial.antigravity.capabilities.verifiedReadOnly, "partial");
  assert.equal(initial.antigravity.capabilities.plan, "unsupported");
  assert.equal(initial.acp.capabilities.verifiedReadOnly, "unsupported");
  assert.equal(initial.acp.capabilities.plan, "unsupported");
  assert.equal(initial.acp.capabilities.asyncQuestions, "unknown");
  assert.equal(initial.acp.capabilities.textAttachments, true);

  // Connected Codex verifies auth; connected ACP negotiates asyncQuestions and keeps auth unknown.
  await agent("connect", { provider: "codex", access: "read" });
  const codex = await settle();
  assert.equal(byId(codex).codex.auth, "authenticated");
  assert.equal(codex.capabilities.switchAccessLive, true);
  assert.equal(codex.capabilities.subagents, true);
  await agent("disconnect");

  await agent("connect", { provider: "acp", access: "read" });
  const acp = await settle();
  assert.equal(byId(acp).acp.auth, "unknown");
  assert.equal(acp.capabilities.asyncQuestions, "supported");
  assert.equal(acp.capabilities.images, "unsupported");
  assert.equal(acp.capabilities.verifiedReadOnly, "unsupported");

  // Discovery cache avoids re-scanning on every status call and refreshes on explicit rescan.
  if (process.platform !== "win32") {
    const dir = await mkdtemp(resolve("target/rescan-test-"));
    const script = resolve(dir, "tool");
    await writeFile(script, "#!/bin/sh\necho ok\n");
    await chmod(script, 0o644);
    const cached = await agentHost(t, { BRAINCODE_ACP: JSON.stringify([script]) });
    await cached.work();
    await cached.work({ type: "add", name: "Scan", folder: null, shared: false });
    await cached.work({ type: "newChat", title: "Scan" });
    assert.equal(byId(await cached.agent("status")).acp.install, "permissionDenied");
    await chmod(script, 0o755);
    assert.equal(byId(await cached.agent("status")).acp.install, "permissionDenied");
    assert.equal(byId(await cached.agent("rescan")).acp.install, "installed");
  }
});

test("profile grants, stale edits, queues and schedules stay bound to one identity", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const env = { BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs")]) };
  const { work, call, agent, settle, data, crash } = await agentHost(t, env);
  await work();
  await work({ type: "add", name: "One", folder: null, shared: false });
  await work({ type: "newChat", title: "First" });
  const { project, chat, projects } = await call("workspace", { action: { type: "load" } });
  const folder = projects[0].folder;
  const save = (profile, status) => call("profiles", { type: "save", profile }, status);
  const input = { id: "", provider: "acp", name: "Work", enabled: true, all: false, projects: [project], version: 0 };
  await save({ ...input, projects: [] }, 400);
  const a = (await save(input)).at(-1);
  const b = (await save({ ...input, name: "Home" })).at(-1);
  assert.notEqual(a.id, b.id);
  await work({ type: "add", name: "Two", folder, shared: true });
  await work({ type: "newChat", title: "Second" });
  await agent("connect", { profile: a.id }, 403);
  await work({ type: "load" }, { project, chat });
  const files = [{ name: "note.txt", mime: "text/plain", data: "saved" }];
  await call("draft", { folder, body: "Keep", files, version: 0 });
  await agent("connect", { profile: a.id });
  assert.equal((await settle()).profile, a.id);
  await agent("prompt", { profile: a.id, body: "wait" });
  await agent("connect", { profile: b.id, previous: a.id }, 409);
  const [queued] = (await agent("enqueue", { profile: a.id, body: "private" })).queue;
  await agent("cancel", { profile: a.id });
  await settle();
  await work();
  await agent("connect", { profile: b.id, previous: a.id });
  assert.equal((await settle()).profile, b.id);
  await agent("prompt", { profile: a.id, body: "late" }, 409);
  await agent("resume", { id: queued.id, profile: b.id }, 409);
  assert.deepEqual((await call("draft", { folder })).files, files);
  const plan = { name: "Later", project, chat: null, body: "never", provider: "acp", profile: a.id,
    model: null, access: "read", days: 127, time: "09:00", enabled: true };
  await call("schedules", { type: "save", plan });
  const off = (await save({ ...a, enabled: false })).find(p => p.id === a.id);
  await save(a, 409);
  const [task] = await call("schedules", { type: "list" });
  assert.equal(task.enabled, false);
  await call("schedules", { type: "run", entry: [task.id, task.version] }, 403);
  await agent("disconnect", { profile: b.id });
  await agent("connect", { profile: a.id, previous: b.id }, 403);
  await call("profiles", { type: "remove", id: a.id, version: off.version });
  const replacement = (await save(input)).at(-1);
  assert.notEqual(replacement.id, a.id);
  const builtin = (await call("profiles", { type: "list" })).find(p => p.id === "acp");
  await call("profiles", { type: "remove", id: builtin.id, version: builtin.version }, 409);
  await save({ ...builtin, enabled: false });
  await agent("connect", {}, 403);
  await crash();
  const second = await agentHost(t, { ...env, BRAINCODE_DATA_DIR: data });
  await second.work({ type: "load" }, { project, chat });
  const status = await second.agent("status");
  assert.equal(status.selected, b.id);
  assert.equal(status.queue[0].profile, a.id);
  assert.equal(status.queue[0].body, "private");
  assert.equal(status.profiles.at(-1).id, replacement.id);
});

test("profile launcher revisions revoke stale work and cancelled connections never replace the selection", {timeout:20000}, async t => {
  const { resolve } = await import("node:path");
  const { agent, call, work, settle } = await agentHost(t, {
    BRAINCODE_ACP: JSON.stringify([process.execPath,resolve("scripts/fixture-agent.mjs")])
  });
  await work();
  await work({type:"add",name:"Revision",folder:null,shared:false});
  await work({type:"newChat",title:"Config"});
  const save = (profile,status) => call("profiles",{type:"save",profile},status);
  const profile = (await save({id:"",name:"Test",provider:"acp",all:true,projects:[],version:0,enabled:true})).at(-1);
  await save({...profile, executable:"relative/path"},400);
  await agent("connect",{profile:profile.id});
  await settle();
  await agent("prompt",{profile:profile.id,body:"wait"});
  await agent("enqueue",{profile:profile.id,body:"held"});
  await agent("cancel",{profile:profile.id});
  await settle();
  await work();
  const changed = (await save({...profile,executable:process.execPath})).at(-1);
  assert.equal(changed.config,2);
  assert.notEqual(changed.quota,profile.quota);
  await agent("connect",{profile:profile.id},403);
  const restored = (await save({...changed,executable:null})).at(-1);
  const key = restored.id + "@" + restored.config;
  await agent("connect",{profile:key,previous:profile.id});
  const state = await settle();
  assert.equal(state.profile,key);
  assert.equal(state.version,"1.2.3");
  await agent("resume",{profile:key,id:state.queue[0].id},409);
  assert.equal((await agent("status")).queue[0].body,"held");
  await agent("disconnect",{profile:key});
  const failed = (await save({id:"",name:"Offline",provider:"acp",all:true,projects:[],version:0,enabled:true})).at(-1);
  await agent("connect",{profile:failed.id,previous:key});
  await agent("disconnect",{profile:failed.id});
  await agent("connect",{profile:key,previous:failed.id});
  assert.equal((await settle()).profile,key);
});

test("a custom executable stays local and a failed handshake never uses another profile", {
  skip: process.platform === "win32", timeout: 20000,
}, async t => {
  const { resolve } = await import("node:path");
  const { writeFile } = await import("node:fs/promises");
  const { agent, settle, call, work, data } = await agentHost(t, {
    BRAINCODE_ACP: "invalid",
    TEST_NODE: process.execPath, TEST_PEER: resolve("scripts/fixture-agent.mjs"),
  });
  await work();
  await work({ type: "add", name: "CLI", folder: null, shared: false });
  await work({ type: "newChat", title: "Launcher" });
  const create = async (name, command) => {
    const executable = resolve(data,name);
    await writeFile(executable, "#!/bin/sh\n" + command + "\n", { mode: 0o700 });
    const profile = { id: "", name, provider: "acp", executable, enabled: true, projects: [], all: true, version: 0 };
    return (await call("profiles", { type: "save", profile })).at(-1);
  };
  const peer = await create("peer", 'exec "$TEST_NODE" "$TEST_PEER"');
  const broken = await create("broken", "exit 1");
  await agent("connect", { profile: peer.id });
  assert.equal((await settle()).phase, "ready");
  await agent("disconnect", { profile: peer.id });
  await agent("connect", { profile: broken.id, previous: peer.id });
  const status = await settle();
  assert.equal(status.phase, "offline");
  assert.equal(status.profile, broken.id);
  assert.equal(status.selected, broken.id);
  assert.deepEqual(await work(), []);
});

test("stale or missing profile lifecycle actions never cancel, disconnect, reset or drop recovery for another profile", { timeout: 25000 }, async t => {
  const { resolve } = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { agent, call, work, settle, data } = await agentHost(t, {
    BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), "recover"]),
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "session"]),
  });
  await work();
  await work({ type: "add", name: "StaleCancel", folder: null, shared: false });
  await work({ type: "newChat", title: "Main" });
  const { project, chat } = await call("workspace", { action: { type: "load" } });
  const save = (profile, status) => call("profiles", { type: "save", profile }, status);
  const a = (await save({ id: "", provider: "acp", name: "Profile A", enabled: true, all: false, projects: [project], version: 0 })).at(-1);
  const b = (await save({ id: "", provider: "acp", name: "Profile B", enabled: true, all: false, projects: [project], version: 0 })).at(-1);

  // Switch from custom profile A to B and start a running turn on B.
  await agent("connect", { profile: a.id });
  assert.equal((await settle()).phase, "ready");
  await agent("disconnect", { profile: a.id });
  await agent("connect", { profile: b.id, previous: a.id });
  assert.equal((await settle()).phase, "ready");
  await agent("prompt", { profile: b.id, body: "wait" });
  while (!(await work()).at(-1).body) await delay(25);

  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  t.after(() => db.close());
  db.exec("PRAGMA busy_timeout=5000");
  const reconnectCount = () => db.prepare("SELECT count(*) AS n FROM reconnect").get().n;
  assert.equal(reconnectCount(), 1);

  // Stale profile A and missing-profile lifecycle actions must fail with 409 stale before any side effect.
  for (const type of ["cancel", "disconnect", "fresh"]) {
    assert.equal(await agent(type, { profile: a.id }, 409), "stale");
    assert.equal(await agent(type, {}, 409), "stale");
  }
  await delay(100);
  const stillRunning = await agent("status");
  assert.equal(stillRunning.phase, "running");
  assert.equal(stillRunning.profile, b.id);
  assert.equal(reconnectCount(), 1);

  // Disabling the active profile must not prevent the controlling user from stopping it.
  await save({ ...b, enabled: false });
  await agent("cancel", { profile: b.id });
  const stopped = await settle();
  assert.equal(stopped.phase, "offline");
  assert.equal(stopped.error, "cancelled");
  assert.equal(stopped.profile, b.id);
  assert.equal(reconnectCount(), 0);
  await work();

  // Config revision bump: stale revision and missing profile cannot fresh/disconnect/cancel the new revision.
  const aV2 = (await save({ ...a, executable: process.execPath })).find(p => p.id === a.id);
  const aV3 = (await save({ ...aV2, executable: null })).find(p => p.id === a.id);
  const aV3Key = aV3.id + "@" + aV3.config;
  await agent("connect", { profile: aV3Key, previous: b.id });
  assert.equal((await settle()).phase, "ready");
  for (const type of ["fresh", "disconnect", "cancel"]) {
    assert.equal(await agent(type, { profile: a.id }, 409), "stale");
    assert.equal(await agent(type, { profile: a.id + "@2" }, 409), "stale");
    assert.equal(await agent(type, {}, 409), "stale");
  }
  assert.equal((await agent("status")).phase, "ready");
  const reset = await agent("fresh", { profile: aV3Key });
  assert.equal(reset.phase, "offline");
  assert.equal(reset.profile, aV3Key);

  // Even when offline, a bound custom profile rejects stale/missing cancel and disconnect.
  for (const type of ["cancel", "disconnect"]) {
    assert.equal(await agent(type, { profile: a.id }, 409), "stale");
    assert.equal(await agent(type, {}, 409), "stale");
  }
  assert.equal((await agent("disconnect", { profile: aV3Key })).phase, "offline");

  // Revised built-in default profile (acp@3) also rejects missing profile and old "acp" revision.
  const builtinAcp = (await call("profiles", { type: "list" })).find(p => p.id === "acp");
  const acpV2 = (await save({ ...builtinAcp, executable: process.execPath })).find(p => p.id === "acp");
  const acpV3 = (await save({ ...acpV2, executable: null })).find(p => p.id === "acp");
  const acpV3Key = acpV3.id + "@" + acpV3.config;
  await agent("connect", { profile: acpV3Key, previous: aV3Key });
  assert.equal((await settle()).phase, "ready");
  for (const type of ["fresh", "disconnect", "cancel"]) {
    assert.equal(await agent(type, { profile: "acp" }, 409), "stale");
    assert.equal(await agent(type, {}, 409), "stale");
  }
  assert.equal((await agent("disconnect", { profile: acpV3Key })).phase, "offline");

  // Parent and subagents: stale parent cancel never stops children; child single/bulk cancel requires each child's profile.
  const pA = (await save({ id: "", provider: "codex", name: "Codex A", enabled: true, all: true, projects: [], version: 0 })).at(-1);
  const pB = (await save({ id: "", provider: "codex", name: "Codex B", enabled: true, all: true, projects: [], version: 0 })).at(-1);
  const c1 = (await save({ id: "", provider: "codex", name: "Child One", enabled: true, all: true, projects: [], version: 0 })).at(-1);
  const c2 = (await save({ id: "", provider: "codex", name: "Child Two", enabled: true, all: true, projects: [], version: 0 })).at(-1);
  await work({ type: "newChat", title: "Parent" });
  const { chat: parent } = await call("workspace", { action: { type: "load" } });
  await agent("connect", { chat: parent, provider: "codex", profile: pA.id, access: "read" });
  assert.equal((await settle()).phase, "ready");
  await agent("disconnect", { chat: parent, profile: pA.id });
  await agent("connect", { chat: parent, provider: "codex", profile: pB.id, previous: pA.id, access: "read" });
  assert.equal((await settle()).phase, "ready");
  await agent("prompt", { chat: parent, profile: pB.id, access: "read", body: "wait" });
  while (!(await work({ type: "load" }, { chat: parent })).at(-1).body) await delay(25);

  const spawnChild = async (title, profile) => {
    await work({ type: "load" }, { chat: parent });
    await work({ type: "newChat", title, parent }, { chat: parent });
    const { chat: child } = await call("workspace", { action: { type: "load" } });
    await agent("connect", { chat: child, provider: "codex", profile: profile.id, access: "read" });
    while ((await agent("status", { chat: child })).phase === "connecting") await delay(25);
    await work({ type: "load" }, { chat: child });
    await agent("prompt", { chat: child, profile: profile.id, access: "read", body: "wait" });
    while (!(await work({ type: "load" }, { chat: child })).at(-1).body) await delay(25);
    return child;
  };
  const child1 = await spawnChild("One", c1);
  const child2 = await spawnChild("Two", c2);
  await work({ type: "load" }, { chat: parent });

  const parentStatus = await agent("status", { chat: parent });
  const byId = Object.fromEntries(parentStatus.children.map(c => [c.id, c]));
  assert.equal(byId[child1].profile, c1.id);
  assert.equal(byId[child2].profile, c2.id);

  // Stale/missing parent cancel must return 409 stale and leave parent and both children running.
  assert.equal(await agent("cancel", { chat: parent, profile: pA.id }, 409), "stale");
  assert.equal(await agent("cancel", { chat: parent }, 409), "stale");
  await delay(100);
  assert.equal((await agent("status", { chat: parent })).phase, "running");
  assert.equal((await agent("status", { chat: child1 })).phase, "running");
  assert.equal((await agent("status", { chat: child2 })).phase, "running");

  // Single child cancel rejects missing/wrong profile and succeeds with the child's own profile (even if disabled).
  assert.equal(await agent("cancel", { chat: child1 }, 409), "stale");
  assert.equal(await agent("cancel", { chat: child1, profile: c2.id }, 409), "stale");
  assert.equal((await agent("status", { chat: child1 })).phase, "running");
  await save({ ...c1, enabled: false });
  await agent("cancel", { chat: child1, profile: c1.id });
  while ((await agent("status", { chat: child1 })).phase === "running") await delay(25);
  assert.equal((await agent("status", { chat: child1 })).error, "cancelled");
  assert.equal((await agent("status", { chat: child2 })).phase, "running");
  assert.equal((await agent("status", { chat: parent })).phase, "running");

  // Bulk stop using each child's reported profile works, and valid parent cancel stops parent (even if disabled).
  await save({ ...pB, enabled: false });
  const child3 = await spawnChild("Three", c2);
  const activeChildren = (await agent("status", { chat: parent })).children.filter(c => c.phase === "running");
  assert.equal(activeChildren.length, 2);
  await Promise.all(activeChildren.map(c => agent("cancel", { chat: c.id, profile: c.profile })));
  while ((await agent("status", { chat: child2 })).phase === "running"
    || (await agent("status", { chat: child3 })).phase === "running") await delay(25);
  assert.equal((await agent("status", { chat: child2 })).error, "cancelled");
  assert.equal((await agent("status", { chat: child3 })).error, "cancelled");
  assert.equal((await agent("status", { chat: parent })).phase, "running");

  await agent("cancel", { chat: parent, profile: pB.id });
  while ((await agent("status", { chat: parent })).phase === "running") await delay(25);
  assert.equal((await agent("status", { chat: parent })).error, "cancelled");
});

test("quota suggestions group launchers, revalidate approvals and survive restart", {
  skip: process.platform === "win32" && "Fixture launchers use POSIX scripts", timeout: 30000,
}, async t => {
  const { resolve } = await import("node:path");
  const { writeFile, chmod } = await import("node:fs/promises");
  const { DatabaseSync } = await import("node:sqlite");
  const fixture = resolve("scripts/fixture-codex.mjs");
  const env = { BRAINCODE_CODEX: JSON.stringify([process.execPath, fixture, "quota"]) };
  const { data, work, agent, settle, call, crash } = await agentHost(t, env);
  await work();
  await work({ type: "add", name: "Quota", folder: null, shared: false });
  await work({ type: "newChat", title: "Limits" });
  const { project, chat, projects } = await call("workspace", { action: { type: "load" } });
  const folder = projects[0].folder;
  const files = [{ name: "keep.txt", mime: "text/plain", data: "Keep" }];
  await call("draft", { folder, body: "Unsent", files, version: 0 });
  const save = profile => call("profiles", { type: "save", profile });
  const create = async (name, executable) => (await save({
    id: "", provider: "codex", name, executable, enabled: true, all: true, projects: [], version: 0,
  })).at(-1);
  const launcher = async (name, mode) => {
    const path = resolve(data, name);
    await writeFile(path, '#!/bin/sh\nexec "' + process.execPath + '" "' + fixture + '" ' + mode + ' "$@"\n', { mode: 0o700 });
    return create(name, path);
  };
  const shared = await create("Shared", null);
  const a = await launcher("One", "no-default-model");
  const b = await launcher("Two", "normal");
  const c = await launcher("Unknown", "normal");
  const duplicate = await create("Duplicate", b.executable);
  const disabled = await launcher("Disabled", "normal");
  await save({...disabled,enabled:false});
  const removed = await launcher("Removed", "normal");
  await call("profiles",{type:"remove", id:removed.id, version:removed.version});
  await work({type:"add", name:"Other project",folder:null,shared:false});
  const other = (await call("workspace",{action:{type:"load"}})).project;
  await work({type:"load"},{project,chat});
  const excluded = await launcher("Excluded","normal");
  await save({...excluded,all:false,projects:[other]});
  for (const row of [disabled,removed,excluded]) {
    await agent("connect",{provider:"codex",profile:row.id},403);
  }
  const unavailable = await launcher("Missing", "normal");
  await chmod(unavailable.executable, 0o600);
  const prefer = (target, status) => call("profiles", { type: "fallback", source: "codex", target }, status);
  await prefer(shared.id, 400);
  await prefer(unavailable.id, 403);
  await agent("connect", { provider:"codex", profile:unavailable.id }, 403);
  for (const [profile, previous] of [[a.id, undefined], [b.id, a.id], ["codex", b.id]]) {
    await agent("connect", { provider: "codex", profile, previous });
    assert.equal((await settle()).phase, "ready");
    if (profile !== "codex") await agent("disconnect", { profile });
  }
  await agent("prompt", { profile: "codex", body: "Original" });
  const failed = await settle();
  assert.equal(failed.error, "quota");
  assert.equal(failed.queue[0].body, "Original");
  await work();
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  const update = (source, used) => db.prepare("UPDATE agent_limits SET used=? WHERE provider=? AND key='codex/primary'").run(used, source);
  update(a.quota, 75);
  update(b.quota, 20);
  const inspect = () => agent("inspect", { profile: "codex", model: "absent" });
  const family = result => result.alternatives.filter(o => o.same);
  const before = await inspect();
  assert.deepEqual(family(before).map(o => [o.profile, o.remaining]), [[b.id, 60], [a.id, 25], [c.id, null]]);
  assert.equal(family(before)[0].model, "small");
  assert.equal(family(before)[1].required, true);
  assert.equal(family(before)[1].model, null);
  await prefer(a.id);
  const proposal = await inspect();
  assert.equal(proposal.selected, "codex");
  assert.equal(family(proposal)[0].preferred, true);
  const approve = (target, status = 200) => agent("selectFallback", {
    profile: "codex", previous: "codex", expected: proposal.selection_version, model: "absent", target,
  }, status);
  const [first, second] = family(proposal);
  await approve({ ...first, profile: shared.id }, 409);
  await approve({ ...first, profile: unavailable.id }, 409);
  await approve({ ...first, profile: duplicate.id }, 409);
  await approve({ ...first, model: "flagship" }, 409);
  update("codex", 20);
  await approve(first, 409);
  update("codex", 100);
  update(a.quota, 100);
  await approve(first, 409);
  update(a.quota, 75);
  db.prepare("UPDATE agent_limits SET status='rejected' WHERE provider=?").run(b.quota);
  assert.ok(!family(await inspect()).some(o => o.profile === b.id));
  db.prepare("UPDATE agent_limits SET resets=unixepoch()-1 WHERE provider=?").run(b.quota);
  assert.equal(family(await inspect()).find(o => o.profile === b.id).remaining, null);
  db.prepare("UPDATE agent_limits SET resets=unixepoch()+600,status=NULL WHERE provider=?").run(b.quota);
  db.close();
  const results = await Promise.allSettled([approve(first), approve(second)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.match(results.find(r => r.status === "rejected").reason.message, /409/);
  const current = await agent("status");
  assert.ok([a.id, b.id].includes(current.selected));
  assert.equal(current.phase, "offline");
  await agent("cancel", { profile: "codex" }, 409);
  assert.deepEqual(current.queue, failed.queue);
  assert.deepEqual((await call("draft", { folder })), { body: "Unsent", files, version: 1 });
  assert.equal((await work()).length, 2);
  await crash();
  const reopened = await agentHost(t, { ...env, BRAINCODE_DATA_DIR: data });
  await reopened.work({ type: "load" }, { project, chat });
  const state = await reopened.agent("status");
  assert.equal(state.selected, current.selected);
  assert.equal(state.profiles.find(p => p.id === "codex").fallbacks[project], a.id);
  assert.deepEqual(state.queue, failed.queue);
});

test("a scheduled run blocked at connection stays skipped after quota reset", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { data, work, call } = await agentHost(t, {
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "full"]),
  });
  await work();
  await work({ type: "add", name: "Schedule", folder: null, shared: false });
  await work({ type: "newChat", title: "Bound" });
  const { project, chat } = await call("workspace", { action: { type: "load" } });
  const plan = { name: "Limited", project, chat, provider: "codex", profile: "codex", model: null,
    body: "Skip", access: "read", days: 127, time: "09:00", enabled: false };
  const [task] = await call("schedules", { type: "save", plan });
  await call("schedules", { type: "run", entry: [task.id, task.version] });
  const runs = async () => (await call("schedules", { type: "list" }))[0].runs;
  while ((await runs())[0].status === "starting") await delay(30);
  assert.equal((await runs())[0].status, "quotaReached");
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  db.exec("UPDATE agent_limits SET resets=unixepoch()-1");
  db.close();
  assert.equal((await work()).length, 0);
  assert.deepEqual((await runs()).map(r => r.status), ["quotaReached"]);
});

test("quota-paused plan requests preserve planning intent across restart and revalidate on manual resume", { timeout: 30000 }, async t => {
  const { mkdtemp } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  // Exact regression reproduction on the quota fixture.
  const { work, agent, settle } = await connectLocal(t, "quota");
  await settle();
  await agent("prompt", { body: "Design", model: "small", plan: true, access: "read" });
  const failed = await settle();
  assert.equal(failed.error, "quota");
  assert.equal(failed.queue.length, 1);
  assert.equal(failed.queue[0].body, "Design");
  assert.equal(failed.queue[0].model, "small");
  assert.equal(failed.queue[0].access, "read");
  await work();
  await agent("connect", { provider: "codex", access: "read" });
  const ready = await settle();
  const resumed = await agent("resume", { id: ready.queue[0].id });
  assert.equal(resumed.planning, true);
  assert.equal(failed.queue[0].plan, true);
  const pausedAgain = await settle();
  assert.equal(pausedAgain.error, "quota");
  assert.equal(pausedAgain.queue.length, 1);
  assert.equal(pausedAgain.queue[0].plan, true);
  const history = await work();
  assert.deepEqual(history.filter(m => m.status).map(m => [m.status, m.plan, m.checkpoint]), [
    ["quota", true, undefined],
    ["quota", true, undefined],
  ]);

  // Persistence across restart, attachments, draft preservation, and read-only / provider validation.
  const data = await mkdtemp(resolve("target/plan-resume-test-"));
  const codex = mode => JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), mode]);
  const copilotNoPlan = JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), "no-plan"]);
  const first = await agentHost(t, { BRAINCODE_DATA_DIR: data, BRAINCODE_CODEX: codex("quota") });
  await first.work();
  await first.work({ type: "add", name: "PlanQuota", folder: null, shared: false });
  await first.work({ type: "newChat", title: "Plan" });
  const initial = await first.call("workspace", { action: { type: "load" } });
  const folder = initial.projects[0].folder;
  const draftFiles = [{ name: "keep.txt", mime: "text/plain", data: "Draft note" }];
  const planImage = { name: "shot.png", mime: "image/png", data: "iVBORw0KGgo=" };
  await first.call("draft", { folder, body: "Unsent draft", files: draftFiles, version: 0 });
  await first.agent("connect", { provider: "codex", access: "read" });
  assert.equal((await first.settle()).phase, "ready");
  await first.agent("prompt", { body: "Design a fix", model: "small", plan: true, access: "read", files: [planImage] });
  const stopped = await first.settle();
  assert.equal(stopped.error, "quota");
  assert.equal(stopped.queue.length, 1);
  assert.equal(stopped.queue[0].plan, true);
  assert.equal(stopped.queue[0].files, 1);
  assert.equal(stopped.queue[0].profile, "codex");
  assert.equal(stopped.queue[0].model, "small");
  first.stop();

  const second = await agentHost(t, {
    BRAINCODE_DATA_DIR: data,
    BRAINCODE_CODEX: codex("planning"),
    BRAINCODE_COPILOT: copilotNoPlan,
  });
  await second.work({ type: "load" }, { project: initial.project, chat: initial.chat });
  // No automatic replay on restart; queue, draft and attachments stay intact.
  assert.equal((await second.work()).length, 2);
  const afterRestart = await second.agent("status");
  assert.equal(afterRestart.queue.length, 1);
  assert.equal(afterRestart.queue[0].plan, true);
  assert.equal(afterRestart.queue[0].model, "small");
  assert.equal(afterRestart.queue[0].files, 1);
  assert.deepEqual(await second.call("draft", { folder }), { body: "Unsent draft", files: draftFiles, version: 1 });

  // Broader access cannot resume a paused read-only plan request.
  await second.agent("connect", { provider: "codex", access: "ask" });
  assert.equal((await second.settle()).phase, "ready");
  assert.equal(await second.agent("resume", { id: afterRestart.queue[0].id }, 409), "stale");
  assert.equal((await second.agent("status")).queue.length, 1);
  await second.agent("disconnect");

  // Reconnecting read-only resumes in Plan mode and completes as a proposal without checkpointing.
  await second.agent("connect", { provider: "codex", access: "read" });
  assert.equal((await second.settle()).phase, "ready");
  const running = await second.agent("resume", { id: afterRestart.queue[0].id });
  assert.equal(running.planning, true);
  const done = await second.settle();
  assert.equal(done.phase, "ready");
  assert.deepEqual(done.queue, []);
  const finalMessages = await second.work();
  assert.equal(finalMessages.at(-2).body, "Design a fix");
  assert.deepEqual(finalMessages.at(-2).attachments.map(f => f.name), ["shot.png"]);
  assert.equal(finalMessages.at(-1).status, "complete");
  assert.equal(finalMessages.at(-1).plan, true);
  assert.equal(finalMessages.at(-1).checkpoint, undefined);
  assert.deepEqual(await second.call("draft", { folder }), { body: "Unsent draft", files: draftFiles, version: 1 });
  await second.agent("disconnect");

  // If the connected provider no longer supports Plan mode, resume refuses and preserves the queue.
  await second.work({ type: "newChat", title: "CopilotPlan" });
  const copilotChat = (await second.call("workspace", { action: { type: "load" } })).chat;
  await second.agent("connect", { provider: "copilot", access: "read" });
  assert.equal((await second.settle()).phase, "ready");
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  t.after(() => db.close());
  const copilotRow = db.prepare(
    `INSERT INTO followups(chat,folder,batch,provider,model,effort,access,plan,body,files,file_count,profile,position)
     VALUES(?,?,-1,'copilot',NULL,NULL,'"read"',1,'Plan on copilot','[]',0,'copilot',1)`
  ).run(copilotChat, folder);
  assert.equal(await second.agent("resume", { id: Number(copilotRow.lastInsertRowid) }, 400), "invalid");
  assert.equal((await second.agent("status")).queue.length, 1);
  assert.equal((await second.agent("status")).queue[0].plan, true);
  assert.equal((await second.work()).length, 0);
  await second.agent("disconnect");

  // A plan entry with non-read-only access is also refused without running or consuming the queue.
  await second.work({ type: "newChat", title: "NonReadPlan" });
  const askChat = (await second.call("workspace", { action: { type: "load" } })).chat;
  await second.agent("connect", { provider: "codex", access: "ask" });
  assert.equal((await second.settle()).phase, "ready");
  const askRow = db.prepare(
    `INSERT INTO followups(chat,folder,batch,provider,model,effort,access,plan,body,files,file_count,profile,position)
     VALUES(?,?,-1,'codex','small',NULL,'"ask"',1,'Unsafe plan','[]',0,'codex',1)`
  ).run(askChat, folder);
  assert.equal(await second.agent("resume", { id: Number(askRow.lastInsertRowid) }, 400), "invalid");
  assert.equal((await second.agent("status")).queue.length, 1);
  assert.equal((await second.agent("status")).queue[0].plan, true);
  assert.equal((await second.work()).length, 0);
});

function transfer(view, status) {
  return { provider: "codex", text: "Reviewed decision", source: view.chat, destination: view.chat,
    revision: view.revision, session: status.session, source_session: status.session, source_version: status.selection_version };
}

test("overflow preserves the Plan request and only retries with explicit reviewed resume", async t => {
  const { agent, settle, work, call, data, crash } = await connectLocal(t, "overflow");
  await settle();
  const body = "Keep this request intact";
  await agent("prompt", { body, model: "small", plan: true, access: "read" });
  const failed = await settle();
  assert.equal(failed.error, "contextOverflow");
  assert.equal(failed.queue[0].body, body);
  assert.equal(failed.queue[0].plan, true);
  const history = await work();
  await agent("connect", { provider: "codex", access: "read" });
  const ready = await settle();
  const view = await call("workspace", { action: { type: "load" } });
  assert.deepEqual(view.messages, history);
  const handoff = { ...transfer(view, ready), text: "Reviewed task" };
  const id = ready.queue[0].id;
  await agent("resume", { id, handoff: { ...handoff, revision: -1 } }, 409);
  assert.equal((await agent("status")).queue.length, 1);
  await agent("resume", { id, handoff });
  assert.equal((await settle()).phase, "ready");
  assert.equal((await work()).at(-2).body, body);
  await agent("fresh");
  await crash();
  const second = await agentHost(t, { BRAINCODE_DATA_DIR: data });
  const saved = await second.call("workspace", { action: { type: "load" }, project: view.project, chat: view.chat });
  assert.deepEqual(saved.boundaries.sort(), [history.at(-1).id, saved.messages.at(-1).id].sort());
  assert.equal(saved.messages.length, 4);
});

test("reviewed returns require a direct branch, unchanged session and current history", async t => {
  const { agent, settle, work, call } = await connectLocal(t, "session");
  await settle();
  await agent("prompt", { body: "Original", model: "small" });
  await settle();
  const history = await work();
  const load = () => call("workspace", { action: { type: "load" } });
  const parent = await load();
  await work({ type: "fork", message: history.at(-1).id, title: "Branch" });
  const branch = await load();
  await work({ type: "newChat", title: "Unrelated" });
  const unrelated = await load();
  await work({ type: "load" }, { chat: parent.chat });
  const view = await load();
  const handoff = { ...transfer(view, await agent("status")), source: branch.chat, source_session: null, source_version: 0 };
  const send = (patch, status) => agent("prompt", { body: "Continue", model: "small", handoff: { ...handoff, ...patch } }, status);
  await send({ source: unrelated.chat }, 409);
  await send({ destination: branch.chat }, 409);
  await send({ source_version: 10 }, 409);
  await agent("fresh");
  await agent("connect", { provider: "codex" });
  const next = await settle();
  await send({}, 409);
  await agent("fresh", { session: handoff.session }, 409);
  assert.deepEqual(await work(), history);
  await send({ session: next.session }, 200);
  assert.equal((await settle()).phase, "ready");
  assert.deepEqual(await work({ type: "load" }, { chat: branch.chat }), branch.messages);
  await work({ type: "add", name: "Another project", folder: null, shared: false });
  const other = await load();
  await work({ type: "moveChat", destination: other.project, keep: false }, { project: parent.project, chat: branch.chat });
  const before = await work({ type: "load" }, { project: parent.project, chat: parent.chat });
  await send({ session: next.session, revision: (await load()).revision }, 409);
  assert.deepEqual(await work(), before);
});

test("fork remaps only session dividers in the copied history", async t => {
  const { agent, settle, work, call } = await connectLocal(t, "session");
  const load = () => call("workspace", { action: { type: "load" } });
  for (const body of ["First", "Second"]) {
    if (body === "Second") await agent("connect", { provider: "codex" });
    await settle();
    await agent("prompt", { body, model: "small" });
    await settle();
    await work();
    await agent("fresh");
  }
  const parent = await load();
  assert.deepEqual(parent.boundaries, [parent.messages[1].id, parent.messages[3].id]);
  await work({ type: "fork", message: parent.messages[2].id, title: "Branch" });
  const branch = await load();
  assert.equal(branch.messages.length, 3);
  assert.deepEqual(branch.boundaries, [branch.messages[1].id]);
  await work({ type: "load" }, { chat: parent.chat });
  assert.deepEqual((await load()).boundaries, parent.boundaries);
});

for (const mode of ["stop", "force"]) test("session tree " + mode, { timeout: 15000 }, async t => {
  const { mkdtemp, readFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const log = resolve(await mkdtemp(resolve("target/tree-")), "heartbeat");
  const { work, agent, settle, call } = await agentHost(t, {
    TREE_LOG: log, BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs")]),
  });
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Tree" });
  await agent("connect");
  await settle();
  await agent("prompt", { body: "tree-" + mode });
  const beats = () => readFile(log, "utf8").catch(() => "");
  while ((await beats()).length < 3 || !(await work()).at(-1).body) await delay(25);
  const { projects: [{ folder }] } = await call("workspace", { action: { type: "load" } });
  await call("draft", { folder, version: 0, body: "Unsent" });
  const { queue } = await agent("enqueue", { body: "Later" });
  const { session } = await agent("status");
  await agent("forceStop", { session }, 409);
  assert.equal((await agent("cancel")).stopping, true);
  if (mode === "force") {
    await agent("forceStop", { session: "stale" }, 409);
    await agent("forceStop", { session });
  }
  assert.equal((await settle()).phase, "offline");
  const history = await work();
  assert.equal(history.length, 2);
  assert.deepEqual((await agent("status")).queue, queue);
  assert.equal((await call("draft", { folder })).body, "Unsent");
  assert.equal(history[1].body, "Tree started");
  assert.equal(history[1].status, "cancelled");
  const last = await beats();
  await delay(350);
  assert.equal(await beats(), last);
});

test("child approvals require exclusive worktrees and stay scoped to each session", { timeout: 30000 }, async t => {
  const { execFileSync } = await import("node:child_process");
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { work, call, agent, settle } = await agentHost(t, {
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "session"]),
  });
  const load = { type: "load" };
  await work();
  await work({ type: "add", name: "Repo", folder: null, shared: false });
  await work({ type: "newChat", title: "Parent" });
  const { chat: parent, projects: [{ folder: cwd }] } = await call("workspace", { action: load });
  const git = (...args) => execFileSync("git", args, { cwd });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=Fixture", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false",
    "commit", "--allow-empty", "-qm", "base");
  const ask = { provider: "codex", access: "ask" };
  await work({ type: "newChat", title: "Shared", parent });
  await agent("connect", ask, 400);
  await agent("connect", { ...ask, access: "edit" }, 400);
  for (const branch of ["one", "two"]) {
    await work(load, { chat: parent });
    await work({ type: "newChat", title: branch, parent, checkout: { kind: "new", base: "main", branch } });
    await agent("connect", { ...ask, access: "edit" }, 400);
    await agent("connect", ask);
    assert.equal((await settle()).phase, "ready");
    await work();
    await agent("prompt", { body: "Review", access: "edit" }, 400);
    await agent("prompt", { body: "Review", access: "ask" });
  }
  await work(load, { chat: parent });
  const children = async () => (await agent("status")).children.slice(0, 2);
  let rows;
  while (!(rows = await children()).every(c => c.approvals.length)) await delay(25);
  const [one, two] = rows;
  const { queue } = await agent("enqueue", { chat: one.id, body: "Stay paused" });
  await work({ type: "newChat", title: "Also here", checkout: { kind: "existing", folder: one.folder } });
  await work(load, { chat: parent });
  const first = one.approvals[0];
  assert.equal(first.detail, "make test");
  assert.equal(first.title, one.folder);
  const answer = { chat: one.id, profile: one.profile, id: first.id, allow: true };
  await agent("decide", { ...answer, profile: "wrong" }, 409);
  await agent("decide", { ...answer, chat: two.id }, 409);
  await agent("decide", answer);
  await agent("decide", answer, 409);
  while (!(rows = await children())[0].approvals.length) await delay(25);
  assert.deepEqual(rows[1].approvals, two.approvals);
  assert.equal(rows[0].approvals[0].kind, "edit");
  await agent("decide", { ...answer, id: rows[0].approvals[0].id, allow: false });
  while ((await children())[0].phase === "running") await delay(25);
  assert.deepEqual((await agent("status", { chat: one.id })).queue, queue);
  await agent("resume", { chat: one.id, id: queue[0].id }, 400);
  await agent("prompt", { chat: one.id, body: "Still shared", access: "ask" }, 400);
  await agent("cancel");
  await agent("decide", { chat: two.id, id: two.approvals[0].id, allow: true }, 409);
  while ((await children())[1].phase === "running") await delay(25);
  const result = (await work(load, { chat: one.id })).at(-1);
  assert.deepEqual(result.steps.slice(-2).map(s => s.status), ["allowed", "declined"]);
  assert.equal((await work(load, { chat: two.id })).at(-1).steps.at(-1).status, "declined");
});

test("objectives persist, snapshot queued prompts and never initiate work", { timeout: 25000 }, async t => {
  const { mkdtemp, readFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const data = await mkdtemp(resolve("target/objective-"));
  const env = { BRAINCODE_DATA_DIR: data, OBJECTIVE_LOG: resolve(data, "prompts"),
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "objective"]) };
  let peer = await agentHost(t, env);
  const load = { type: "load" };
  const view = () => peer.call("workspace", { action: load });
  const set = (text, paused = false) => ({ type: "objective", text, paused });
  await peer.work();
  await peer.work({ type: "add", name: "Repo", folder: null, shared: false });
  await peer.work({ type: "newChat", title: "Parent" });
  const { project, chat } = await view();
  await peer.work({ type: "newChat", title: "Child", parent: chat });
  await peer.call("workspace", { action: set("No") }, 400);
  await peer.work(load, { project, chat });
  await peer.call("workspace", { action: set("x".repeat(2001)) }, 400);
  await peer.work(set("🙂".repeat(2000)));
  const goal = "Keep it small\nTest it";
  await peer.work(set(goal, true));
  const restart = async paused => {
    await peer.crash();
    peer = await agentHost(t, env);
    await peer.work(load, { project, chat });
    assert.deepEqual((await view()).objective, { text: goal, paused });
  };
  await restart(true);
  await peer.work(set(goal));
  await restart(false);
  assert.equal((await view()).messages.length, 0);
  const connect = async access => {
    await peer.agent("connect", { provider: "codex", access });
    assert.equal((await peer.settle()).phase, "ready");
    await peer.work();
  };
  await connect("ask");
  await peer.agent("prompt", { body: "First" });
  const delay = (await import("node:timers/promises")).setTimeout;
  while (!(await peer.agent("status")).approvals.length) await delay(25);
  await peer.work();
  await peer.agent("enqueue", { body: "Later" });
  await peer.work(set("Replacement"));
  await peer.agent("cancel");
  await peer.settle();
  await peer.work();
  await peer.work(set(null));
  await connect("ask");
  const [entry] = (await peer.agent("status")).queue;
  assert.equal(entry.objective, goal);
  await peer.agent("resume", { id: entry.id });
  while (!(await peer.agent("status")).approvals.length) await delay(25);
  await peer.agent("cancel");
  await peer.settle();
  await peer.work();
  await connect("read");
  await peer.agent("prompt", { body: "After clear" });
  await peer.settle();
  await peer.work();
  await peer.work(set(goal, true));
  await peer.agent("prompt", { body: "Paused" });
  await peer.settle();
  const messages = await peer.work();
  assert.deepEqual(messages.filter(m => !m.status).map(m => m.objective), [goal, goal, undefined, undefined]);
  await peer.work(set(goal));
  const [task] = await peer.call("schedules", { type: "save", entry: null, plan: {
    name: "Check", project, chat, body: "Scheduled", provider: "codex", model: "small",
    access: "read", days: 127, time: "09:00", enabled: false,
  } });
  await peer.call("schedules", { type: "run", entry: [task.id, task.version] });
  while ((await view()).messages.length < 10) await delay(25);
  await peer.settle();
  assert.equal((await view()).messages.at(-2).objective, undefined);
  const sent = (await readFile(env.OBJECTIVE_LOG, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.deepEqual(sent, ["First\n\nObjective\n" + goal, "Later\n\nObjective\n" + goal, "After clear", "Paused", "Scheduled"]);
});

async function comparison(t, mode = "compare", body = "Compare this") {
  const { resolve } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const { mkdtemp, readFile, writeFile } = await import("node:fs/promises");
  const { setTimeout: delay } = await import("node:timers/promises");
  const log = resolve(await mkdtemp(resolve("target/compare-")), "requests");
  await writeFile(log, "");
  const env = {
    COMPARE_LOG: log,
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), mode === "hold" ? mode : "compare"]),
    BRAINCODE_CLAUDE: JSON.stringify([process.execPath, resolve("scripts/fixture-claude.mjs"), "--mode", mode]),
  };
  const host = await agentHost(t, env);
  const { work, call, agent } = host;
  await work();
  await work({ type: "add", name: "Repo", folder: null, shared: false });
  await work({ type: "newChat", title: "Parent" });
  await work({ type: "objective", text: "Private parent objective", paused: false });
  const { project, chat, revision, projects: [{ folder }] } = await call("workspace", { action: { type: "load" } });
  const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Fixture", "-c", "user.email=test@example.invalid",
    "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
  const { version } = await call("draft", { folder, body, files: [], version: 0 });
  const rows = [
    { provider: "codex", profile: "codex", model: "small" },
    { provider: "codex", profile: "codex", model: "large", effort: "high" },
    { provider: "claude", profile: "claude", model: "default" },
  ];
  const launch = { type: "launch", revision, version, base: "main", access: "read", rows };
  await call("compare", { type: "eligible" }, 400);
  await call("compare", launch, 400);
  git(folder, "init", "-q", "-b", "main");
  await writeFile(resolve(folder, "tracked"), "base");
  git(folder, "add", "tracked");
  git(folder, "commit", "-qm", "base");
  const wait = async predicate => {
    for (;;) {
      const { children } = await agent("status");
      if (children.length && children.every(predicate)) return children;
      await delay(30);
    }
  };
  const requests = async () => (await readFile(log, "utf8")).split("\n").filter(Boolean).map(line => JSON.parse(line));
  return { ...host, git, folder, project, chat, launch, requests, wait, env };
}

test("comparison pins three worktrees, sends once, rejects stale and ineligible launches", { timeout: 20000 }, async t => {
  const { git, call, folder, launch, requests, wait, data } = await comparison(t);
  const { DatabaseSync } = await import("node:sqlite");
  const { resolve } = await import("node:path");
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  t.after(() => db.close());
  db.prepare("UPDATE settings SET brain=?").run(folder);
  await call("compare", { type: "eligible" }, 403);
  await call("compare", { type: "options" }, 403);
  await call("compare", launch, 403);
  db.exec("UPDATE settings SET brain=NULL");
  assert.equal(await call("compare", { type: "eligible" }), true);
  await call("compare", { ...launch, access: "edit" }, 400);
  const attached = await call("draft", { folder, version: launch.version, body: "Compare this",
    files: [{ name: "note.txt", mime: "text/plain", data: "private" }] });
  await call("compare", { ...launch, version: attached.version }, 400);
  const saved = await call("draft", { folder, version: attached.version, body: "Compare this", files: [] });
  await call("compare", launch, 409);
  launch.version = saved.version;
  await call("compare", { ...launch, rows: launch.rows.slice(0, 1) }, 400);
  await call("compare", { ...launch, rows: [...launch.rows.slice(0, 2), { ...launch.rows[2], profile: "missing" }] }, 403);
  assert.equal(git(folder, "worktree", "list").split("\n").length, 1);
  await call("compare", launch);
  await call("compare", launch, 409);
  const rows = await wait(c => c.phase === "complete");
  assert.equal(rows.length, 3);
  assert.equal(new Set(rows.map(r => r.folder)).size, 3);
  const large = rows.find(c => c.comparison.model === "large");
  assert.equal(large.result, null);
  assert.ok(large.comparison.tokens > 0);
  const result = await call("compare", { type: "result", child: large.id, message: large.comparison.message });
  assert.equal(result.body, "Turn 1 (large/high) " + "Long reply ".repeat(60) + "✓");
  assert.equal(result.changed, null);
  assert.equal(git(folder, "worktree", "list").split("\n").length, 4);
  for (const row of rows) {
    assert.equal(git(row.folder, "rev-parse", "HEAD"), git(folder, "rev-parse", "HEAD"));
    assert.match(git(row.folder, "branch", "--show-current"), /^compare\//);
    assert.equal((await call("draft", { chat: row.id, folder: row.folder })).body, "");
    await call("compare", { type: "eligible", chat: row.id }, 403);
    const { revision } = await call("workspace", { action: { type: "load" } });
    await call("compare", { ...launch, revision, chat: row.id }, 403);
  }
  assert.equal((await call("draft", { folder })).body, "");
  assert.deepEqual((await requests()).sort(), rows.map(r => [r.folder, "Compare this"]).sort());
});

test("comparison isolates connection failure and preserves a manual draft", { timeout: 20000 }, async t => {
  const { launch, call, wait, requests } = await comparison(t, "fail");
  await call("compare", launch);
  const rows = await wait(c => !["connecting", "running"].includes(c.phase));
  assert.equal(rows.filter(c => c.phase === "complete").length, 2);
  const failed = rows.find(c => c.profile === "claude");
  assert.ok(!["idle", "complete", "paused"].includes(failed.phase));
  assert.equal((await call("draft", { chat: failed.id, folder: failed.folder })).body, "Compare this");
  assert.equal((await requests()).length, 2);
});

test("comparison restart never sends pending prompts", { timeout: 20000 }, async t => {
  const { launch, call, wait, requests, crash, data, project, chat, env } = await comparison(t, "hold");
  await call("compare", launch);
  await wait(c => c.phase === "connecting");
  await crash();
  const host = await agentHost(t, { ...env, BRAINCODE_DATA_DIR: data });
  await host.work({ type: "load" }, { project, chat });
  const { children } = await host.agent("status");
  assert.deepEqual(children.map(c => c.phase), ["paused", "paused", "paused"]);
  for (const row of children) assert.equal((await host.call("draft", { chat: row.id, folder: row.folder })).body, "Compare this");
  assert.deepEqual(await requests(), []);
});

test("comparison keeps approvals separate and stops all runs including detached commands", { timeout: 20000 }, async t => {
  const { readFile, writeFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { agent, call, wait, env, launch } = await comparison(t, "compare", "compare-stop");
  await call("compare", { ...launch, access: "ask" });
  const rows = await wait(c => c.approvals.length);
  const [one, two] = rows.filter(c => c.profile === "codex");
  assert.equal(await call("compare", { type: "clean", child: one.id, comparison: one.comparison.id, confirm: true }, 409), "running");
  const answer = { chat: one.id, profile: one.profile, id: one.approvals[0].id, allow: false };
  await agent("decide", { ...answer, chat: two.id }, 409);
  await agent("decide", answer);
  const next = await wait(c => c.id !== one.id || c.approvals[0]?.kind === "edit");
  assert.deepEqual(next.find(c => c.id === two.id).approvals, two.approvals);
  const beats = () => readFile(env.COMPARE_LOG + ".beats", "utf8").catch(() => "");
  while ((await beats()).length < 3) await delay(30);
  await Promise.all(rows.map(c => agent("cancel", { chat: c.id, profile: c.profile })));
  const ended = await wait(c => c.phase === "cancelled");
  const last = await beats();
  await delay(350);
  assert.equal(await beats(), last);
  const child = ended[0];
  await writeFile(resolve(child.folder, "tracked"), "changed");
  await writeFile(resolve(child.folder, "new"), "untracked");
  const result = await call("compare", { type: "result", child: child.id, message: child.comparison.message });
  assert.equal(result.changed, 2);
});

test("comparison pauses an unavailable live model without a fallback send", { timeout: 15000 }, async t => {
  const { call, wait, launch, requests } = await comparison(t);
  launch.rows[0].model = "retired";
  await call("compare", launch);
  const rows = await wait(c => !["connecting", "running"].includes(c.phase));
  const unavailable = rows.find(c => c.comparison.model === "retired");
  assert.equal(unavailable.phase, "modelUnavailable");
  assert.equal((await call("draft", { chat: unavailable.id, folder: unavailable.folder })).body, "Compare this");
  assert.equal((await requests()).length, 2);
});

test("comparison cleanup rechecks ownership, terminal, files and commits and keeps replies", { timeout: 25000 }, async t => {
  const { call, launch, wait, folder, git } = await comparison(t);
  const { resolve } = await import("node:path");
  const { writeFile, stat } = await import("node:fs/promises");
  await call("compare", launch);
  const [first, second, third] = await wait(c => c.phase === "complete");
  const clean = c => ({ type: "clean", child: c.id, comparison: c.comparison.id, confirm: true });
  await call("compare", { ...clean(first), comparison: "other" }, 409);
  await call("compare", { ...clean(first), confirm: false }, 400);
  await writeFile(resolve(first.folder, "tracked"), "edited");
  assert.equal(await call("compare", clean(first), 409), "dirtyWorktree");
  git(first.folder, "add", "tracked");
  git(first.folder, "commit", "-qm", "work");
  assert.equal(await call("compare", clean(first), 409), "changedBranch");
  await writeFile(resolve(second.folder, "untracked"), "work");
  assert.equal(await call("compare", clean(second), 409), "dirtyWorktree");
  const terminal = action => call("terminal", { chat: third.id, action });
  const { id } = await terminal({ type: "open", shell: process.platform === "win32" ? "cmd" : "sh", folder: third.folder });
  assert.equal(await call("compare", clean(third), 409), "terminalOpen");
  await terminal({ type: "close", id });
  const branch = git(third.folder, "branch", "--show-current");
  assert.deepEqual(await call("compare", clean(third)), { branchRemoved: true });
  await assert.rejects(stat(third.folder), { code: "ENOENT" });
  assert.equal(git(folder, "branch", "--list", branch), "");
  assert.ok((await call("compare", { type: "result", child: third.id, message: third.comparison.message })).body);
  await call("compare", clean(third), 409);
  assert.ok((await stat(first.folder)).isDirectory() && (await stat(second.folder)).isDirectory());
});

test("phone access owns only the foreground reader and restores the selected port", { timeout: 30000 }, async t => {
  const { mkdtemp, readFile, writeFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const file = resolve(await mkdtemp(resolve("target/phone-")), "mode");
  const env = { BRAINCODE_TAILSCALE: JSON.stringify([process.execPath, resolve("scripts/fixture-phone.mjs"), file]) };
  let host = await agentHost(t, env);
  const phone = type => host.call("phone", { type });
  const reader = (await fetch(host.origin + "/pair")).url.slice(0, -5);
  const authority = "computer.example.invalid:8444";
  const address = "https://" + authority;
  async function probe(url, path, origin = address, client = true, name = authority, method = "POST") {
    const headers = { Host: name, Origin: origin, "content-type": "application/json" };
    if (client) headers["x-braincode-client"] = "web";
    const request = httpRequest(url + path, { method, headers });
    request.end(method === "POST" ? JSON.stringify({ invitation: "0".repeat(64) }) : undefined);
    const [response] = await once(request, "response");
    response.resume();
    return response.statusCode;
  }
  const pair = (...args) => probe(reader, "/api/pair", ...args);
  const service = async () => JSON.parse(await readFile(file + ".json"));
  async function gone(pid) {
    for (let i = 0; i < 100; i++) {
      try { process.kill(pid, 0); } catch (e) { assert.equal(e.code, "ESRCH"); return; }
      await delay(20);
    }
    assert.fail("Fixture still alive");
  }
  assert.equal((await phone("status")).enabled, false);
  assert.equal(await pair(), 403);
  assert.equal(await probe(host.origin, "/api/phone"), 403);
  assert.equal(await probe(host.origin, "/api/phone", host.origin, false, new URL(host.origin).host), 403);
  await writeFile(file, "occupied");
  assert.equal((await phone("open")).address, address);
  const first = await service();
  assert.equal(first.target, reader);
  assert.equal(await probe(reader, "/pair", address, true, authority, "GET"), 200);
  assert.equal(await pair(), 401);
  assert.equal(await pair("http://" + authority), 403);
  assert.equal(await pair(address, false), 403);
  assert.equal(await pair(address, true, "computer.example.invalid:8443"), 403);
  assert.equal(await pair("https://computer.example.invalid:8443"), 403);
  assert.equal(await probe(host.origin, "/api/phone"), 403);
  const source = await readFile("host/lib.rs", "utf8");
  const owner = source.split("let app = assets")[1].split(".layer(middleware::")[0];
  assert.ok(!owner.includes(".merge(") && !owner.includes(".nest("));
  const routes = [...owner.matchAll(/\.route\(\s*"([^"]+)",\s*(get|post)\(/g)];
  assert.equal(routes.length, owner.match(/\.route\(/g).length);
  for (const [, path, method] of routes) {
    if (path === "/pair") continue; // Shared path, separate handlers.
    assert.ok([403, 404].includes(await probe(reader, path, address, true, authority, method.toUpperCase())), path);
  }
  assert.equal((await phone("close")).enabled, false);
  await gone(first.pid);
  assert.equal(await pair(), 403);
  assert.equal(await probe(host.origin, "/api/phone"), 403);
  await phone("open");
  const second = await service();
  const data = host.data;
  const restart = () => agentHost(t, { ...env, BRAINCODE_DATA_DIR: data });
  await writeFile(file, "free");
  host.stop();
  await gone(second.pid);
  host = await restart();
  assert.equal((await phone("status")).address, address);
  const third = await service();
  await host.crash();
  await gone(third.pid);
  await writeFile(file, "timeout");
  host = await restart();
  assert.equal((await fetch(host.origin + "/api/host", { signal: AbortSignal.timeout(2500) })).status, 200);
  assert.equal((await phone("status")).error, "notRunning");
  await phone("close");
});

test("phone failures stay local and require explicit retry", { timeout: 15000 }, async t => {
  const { resolve } = await import("node:path");
  const { writeFile, mkdtemp } = await import("node:fs/promises");
  const { setTimeout: delay } = await import("node:timers/promises");
  const file = resolve(await mkdtemp(resolve("target/phone-errors-")), "mode");
  const missing = await agentHost(t, { BRAINCODE_TAILSCALE: JSON.stringify([file]) });
  assert.equal((await missing.call("phone", { type: "open" })).error, "notInstalled");
  const host = await agentHost(t, { BRAINCODE_TAILSCALE: JSON.stringify([process.execPath, resolve("scripts/fixture-phone.mjs"), file]) });
  for (const [mode, error] of Object.entries({ offline: "notRunning", cert: "noCertificates", denied: "notPermitted", busy: "portBusy", large: "unexpectedExit" })) {
    await writeFile(file, mode);
    assert.equal((await host.call("phone", { type: "open" })).error, error);
  }
  await writeFile(file, "free");
  assert.ok((await host.call("phone", { type: "open" })).address);
  await writeFile(file, "exit");
  while ((await host.call("phone", { type: "status" })).address) await delay(25);
  await writeFile(file, "free");
  assert.equal((await host.call("phone", { type: "status" })).error, "unexpectedExit");
});

test("reader polls disclose only public reply states and skip unchanged content", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { DatabaseSync } = await import("node:sqlite");
  const { data, call, work, agent, settle, approval } = await agentHost(t, {
    BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), "async-questions"]),
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs")]),
  });
  const { port, invitation } = await call("devices", { type: "invite", name: "Phone", readable: true });
  const origin = "http://127.0.0.1:" + port;
  const manifest = await (await fetch(origin + "/reader.webmanifest")).json();
  assert.equal(manifest.start_url, "/pair");
  assert.equal(manifest.display, "standalone");
  for (const icon of manifest.icons) {
    const png = Buffer.from(await (await fetch(origin + icon.src)).arrayBuffer());
    assert.equal(png.readUInt32BE(16) + "x" + png.readUInt32BE(20), icon.sizes);
  }
  const headers = { origin, "x-braincode-client": "web", "content-type": "application/json" };
  const post = (path, body) => fetch(origin + "/api/" + path, { method: "POST", headers, body: JSON.stringify(body) });
  const pair = await post("pair", { invitation });
  headers.cookie = pair.headers.get("set-cookie").split(";")[0];
  const id = await pair.json();
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  t.after(() => db.close());
  db.exec("UPDATE device_grants SET updated=unixepoch()-15");
  const lastActive = () => db.prepare("SELECT updated FROM device_grants").get().updated;
  const initial = lastActive();
  await work();
  await work({ type: "add", name: "Watch", folder: null, shared: false });
  await work({ type: "newChat", title: "Stream" });
  const { project, chat } = await call("workspace", { action: { type: "load" } });
  const read = revision => post("device/" + id, { type: "view", project, chat, revision });
  const view = async revision => (await read(revision)).json();
  await agent("connect");
  await settle();
  await agent("prompt", { body: "Ask in parallel" });
  while (!(await work()).at(-1).body.includes("Independent work")) await delay(25);
  const question = await view();
  assert.equal(question.activity, "question");
  assert.equal((await call("activity", {}))[chat].status, "question");
  assert.doesNotMatch(JSON.stringify(question), /Which module|folder|Private test content/);
  assert.deepEqual(await view(question.revision), { revision: question.revision });
  assert.equal(lastActive(), initial);
  await agent("answer", { id: (await agent("status")).question.id, answers: [{ selected: [], text: "Editor" }] });
  await settle();
  assert.equal((await view(question.revision)).activity, "finished");
  const finished = (await call("activity", {}))[chat];
  assert.equal(finished.status, "finished");
  assert.deepEqual(await call("activity", { seen: [[chat, finished.message]] }), {});
  await work();
  await agent("prompt", { body: "wait" });
  assert.equal((await view()).activity, "working");
  assert.equal((await call("activity", {}))[chat].status, "working");
  await agent("cancel");
  await settle();
  assert.equal((await view()).activity, "stopped");
  assert.deepEqual(await call("activity", {}), {});
  await work();
  await agent("connect");
  await settle();
  await agent("prompt", { body: "exit" });
  await settle();
  assert.equal((await view()).activity, "failed");
  assert.equal((await call("activity", {}))[chat].status, "failed");
  await work();
  await agent("connect", { provider: "codex", access: "ask" });
  await settle();
  await agent("prompt", { body: "work", access: "ask" });
  await approval();
  const waiting = await view();
  assert.equal(waiting.activity, "approval");
  assert.equal((await call("activity", { seen: [[chat, finished.message]] }))[chat].status, "approval");
  assert.equal((await call("activity", {}))[chat].status, "approval");
  assert.ok(!JSON.stringify(waiting).includes("make test"));
  await call("devices", { type: "revoke", id, project: undefined, chat: undefined, revision: undefined });
  assert.equal((await read(waiting.revision)).status, 401);
  await agent("cancel");
  await settle();
});

test("phone commands bind sessions, permissions, decisions and durable queue receipts", { timeout: 30000 }, async t => {
  const { resolve } = await import("node:path");
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { DatabaseSync } = await import("node:sqlite");
  const data = await mkdtemp(resolve("target/manage-"));
  const file = resolve(data, "mode");
  await writeFile(file, "free");
  const start = (codex = [resolve("scripts/fixture-codex.mjs"), "phone"]) => agentHost(t, {
    BRAINCODE_DATA_DIR: data,
    BRAINCODE_CODEX: JSON.stringify([process.execPath, ...codex]),
    BRAINCODE_TAILSCALE: JSON.stringify([process.execPath, resolve("scripts/fixture-phone.mjs"), file]),
  });
  let host = await start();
  const admin = (type, args) => host.call("devices", { type, ...args, project: undefined, chat: undefined, revision: undefined });
  const phone = type => host.call("phone", { type, project: undefined, chat: undefined, revision: undefined });
  assert.ok((await phone("open")).address);
  const invitation = await admin("invite", { readable: true, name: "Test" });
  let origin = "http://127.0.0.1:" + invitation.port;
  const headers = { origin, "content-type": "application/json", "x-braincode-client": "web" };
  const post = (path, body) => fetch(origin + "/api/" + path, { method: "POST", headers, body: JSON.stringify(body) });
  const pair = await post("pair", { invitation: invitation.invitation });
  headers.cookie = pair.headers.get("set-cookie").split(";")[0];
  const id = await pair.json();
  const manage = enabled => admin("manage", { id, enabled });
  const { work, agent, settle, approval } = host;
  await work();
  await work({ type: "add", name: "Phone", folder: null, shared: false });
  await work({ type: "newChat", title: "Existing" });
  const { project, chat } = await host.call("workspace", { action: { type: "load" } });
  const request = body => post("device/" + id, { project, chat, ...body });
  const view = async () => (await request({ type: "view" })).json();
  const control = async (action, status = 200) => {
    const res = await request({ type: "control", action });
    const body = await res.text();
    assert.equal(res.status, status, body);
    return status === 422 ? body : JSON.parse(body);
  };
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  t.after(() => db.close());
  db.exec("PRAGMA busy_timeout=5000");
  const send = (session, body, nonce = body) => ({ type: "send", session, body, nonce });
  const reconnect = { type: "reconnect" };
  const session = "stale";
  for (const action of [send(session, "x"), reconnect, { type: "stop", session },
    { type: "decide", session, id: 1, allow: true }, { type: "answer", session, id: 1, answers: [] }]) {
    await control(action, 403);
  }
  await manage(true);
  await control(reconnect, 403);
  for (const field of ["provider", "model", "effort", "access", "plan", "files", "unknown"]) {
    await control({ ...send(session, "x"), [field]: "edit" }, 422);
  }
  await control({ ...reconnect, access: "edit" }, 422);
  await control({ type: "answer", session, id: 1, answers: [{ selected: [], text: "x", files: [] }] }, 422);
  await agent("connect", { provider: "codex", access: "read" });
  const read = (await settle()).session;
  await control(send(read, "questions", "queue-start"));
  while (!(await view()).control.question) await delay(20);
  const question = (await view()).control.question;
  for (const body of ["one", "two", "two"]) assert.equal((await control(send(read, body))).queued, true);
  await control({ type: "answer", session: read, id: question.id, answers: [{ selected: [0], text: "" }, { selected: [], text: "queue" }] });
  while (db.prepare("SELECT count(*) AS n FROM followups").get().n) await delay(20);
  await settle();
  assert.deepEqual((await work()).filter(m => !m.status).map(m => m.body), ["questions", "one", "two"]);
  const first = send(read, "wait");
  assert.deepEqual(await Promise.all([control(first), control(first)]), [{ queued: false }, { queued: false }]);
  assert.equal((await agent("status")).access, "read");
  assert.equal(await control(send(read, "changed", "wait"), 409), "duplicate");
  const queued = send(read, "paused");
  assert.deepEqual(await control(queued), { queued: true });
  assert.deepEqual(await control(queued), { queued: true });
  await control({ type: "stop", session: read });
  await settle();
  assert.equal(db.prepare("SELECT count(*) AS n FROM followups").get().n, 1);
  await control(reconnect);
  assert.equal((await settle()).access, "read");
  await agent("disconnect");
  await work();
  await agent("connect", { provider: "codex", access: "edit" });
  const edit = (await settle()).session;
  await control(send(edit, "edit"));
  assert.equal((await agent("status")).access, "edit");
  await approval();
  await control({ type: "stop", session: edit });
  await settle();
  await control(reconnect);
  const ask = await settle();
  assert.equal(ask.access, "ask");
  await control(send(ask.session, "questions"));
  while (!(await view()).control.question) await delay(20);
  const form = (await view()).control.question;
  async function race(action, change, expected) {
    const pending = httpRequest(origin + "/api/device/" + id, { method: "POST", headers });
    const response = once(pending, "response");
    pending.write('{"type":"control",');
    await change();
    pending.end(JSON.stringify({ project, chat, action }).slice(1));
    const [res] = await response;
    res.resume();
    assert.equal(res.statusCode, expected);
  }
  await race({ type: "stop", session: ask.session }, () => manage(false), 403);
  assert.equal((await view()).control, undefined);
  const answer = { type: "answer", session: ask.session, id: form.id, answers: [{ selected: [0], text: "" }, { selected: [], text: "scope" }] };
  await control(answer, 403);
  await manage(true);
  await control(answer);
  await settle();
  await control(answer, 409);
  await control(send(ask.session, "long"));
  await approval();
  const card = (await view()).control.approval;
  assert.ok(card.detail.endsWith("END") && card.detail.length > 16000);
  assert.equal(card.reason, "Check all targets");
  assert.equal((await agent("status")).access, "ask");
  const decide = { type: "decide", id: card.id, allow: true, session: ask.session };
  await control({ ...decide, session: edit }, 409);
  await control({ ...decide, id: 0 }, 409);
  await agent("decide", { id: card.id, allow: false });
  await control(decide, 409);
  const patch = await approval();
  assert.notEqual(patch.id, card.id);
  await control({ ...decide, id: patch.id });
  await settle();
  assert.equal((await view()).control.approval, null);
  await race(send(ask.session, "late"), () => phone("close"), 403);
  await control(send(ask.session, "late"), 403);
  await host.crash();
  host = await start(["-e", ""]);
  headers.origin = origin = "http://127.0.0.1:" + (await admin("list")).port;
  await phone("open");
  assert.deepEqual(await control(first), { queued: false });
  assert.deepEqual(await control(queued), { queued: true });
  assert.equal(db.prepare("SELECT count(*) AS n FROM messages WHERE body='wait'").get().n, 1);
  await control(reconnect);
  while ((await view()).control?.phase !== "offline") await delay(20);
  // Simulate a previously isolated child now sharing its parent's folder.
  db.exec(`INSERT INTO chats(project,title) VALUES(${project},'Parent');
    UPDATE chats SET parent=last_insert_rowid() WHERE id=${chat}`);
  assert.equal(await control(reconnect, 400), "invalid");
  db.exec(`UPDATE chats SET parent=NULL WHERE id=${chat}`);
  const folder = db.prepare("SELECT folder FROM projects WHERE id=?").get(project).folder;
  db.prepare("UPDATE settings SET brain=?").run(resolve(folder, "vault"));
  assert.equal(await control(reconnect, 403), "forbidden");
  db.exec("UPDATE settings SET brain=NULL");
  for (const table of ["projects", "chats"]) {
    db.exec(`UPDATE ${table} SET archived=1`);
    await control(reconnect, 409);
    db.exec(`UPDATE ${table} SET archived=0`);
  }
  await race(reconnect, () => admin("revoke", { id }), 401);
  await control(reconnect, 401);
  await phone("close");
});

test("first send retries keep one conversation, its manual title and its draft until acceptance", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const { agent, work, call, settle } = await agentHost(t, {
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "session"]),
  });
  await work();
  await work({ type: "add", name: "First", folder: null, shared: false });
  const first = { id: crypto.randomUUID(), body: "", files: [{ name: "readme.txt", mime: "text/plain", data: "Hello" }] };
  const action = { type: "newChat", title: "readme.txt", first };
  await work(action);
  const { chat, projects } = await call("workspace", { action: { type: "load" } });
  const draft = () => call("draft", { folder: projects[0].folder });
  await work({ type: "rename", title: "Manual" });
  const retry = await call("workspace", { action, revision: 0, chat: null });
  assert.equal(retry.chat, chat);
  assert.deepEqual(retry.chats.map(c => c.title), ["Manual"]);
  await agent("connect", { provider: "codex" });
  assert.equal((await settle()).phase, "ready");
  await work();
  const prompt = { provider: "codex", body: "", files: first.files, draft_version: 1, model: "small" };
  await agent("prompt", { ...prompt, effort: "invalid" }, 400);
  assert.deepEqual((await draft()).files, first.files);
  await agent("prompt", prompt);
  await settle();
  assert.deepEqual((await draft()).files, []);
  assert.equal((await work()).length, 2);
  await agent("prompt", prompt, 409);
  assert.equal((await work()).length, 2);
});

test("saving a local first note creates no session and retries do not append another note", async t => {
  const { work, call } = await agentHost(t);
  await work();
  await work({ type: "add", name: "Notes", folder: null, shared: false });
  const first = { id: crypto.randomUUID(), note: true, body: "Local note", files: [] };
  const action = { type: "newChat", title: first.body, first };
  const one = await work(action);
  const retry = await call("workspace", { action, chat: null });
  assert.equal(retry.chats.length, 1);
  assert.deepEqual(retry.messages, one);
  assert.deepEqual(one.map(m => m.body), [first.body]);
  assert.deepEqual(await call("activity", {}), {});
});

test("a request that hit a limit continues in the same session after the reset", { timeout: 30000 }, async t => {
  const { setTimeout: delay } = await import("node:timers/promises");
  const { data, work, agent, call, settle } = await connectLocal(t, "renew");
  await settle();
  assert.deepEqual(await call("preferences", {}), { awake: true, renew: false });
  await agent("renew", { profile: "codex", value: true }, 409);
  await agent("prompt", { body: "Original" });
  const held = await settle();
  assert.equal(held.phase, "ready");
  assert.equal(held.error, "quota");
  assert.equal(held.renewing, false);
  assert.ok(held.renews > Date.now() / 1000);
  assert.equal(held.queue[0].body, "Original");
  // Only the interrupted request continues on its own, not another one that moved ahead of it.
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(data + "/workspace.sqlite3");
  const columns = "chat,folder,batch,provider,model,effort,access,plan,files,file_count,profile,objective";
  db.exec(`INSERT INTO followups(${columns},body,position) SELECT ${columns},'Other',position-1 FROM followups`);
  await agent("renew", { profile: "codex", value: true });
  while ((await agent("status")).renewing) await delay(100);
  assert.deepEqual((await agent("status")).queue.map(row => row.body), ["Other", "Original"]);
  db.exec("DELETE FROM followups WHERE body='Other'");
  db.close();
  assert.equal((await agent("renew", { profile: "codex", value: true })).renewing, true);
  let last;
  do { await delay(200); last = (await work()).at(-1); } while (last.status !== "complete");
  const done = await settle();
  assert.equal(done.session, held.session);
  assert.equal(done.error, null);
  assert.equal(done.renews, null);
  assert.equal(done.queue.length, 0);
  // The note is for the agent. The conversation shows what the user wrote.
  assert.deepEqual((await work()).map(m => m.body).filter((_, i) => i % 2 === 0), ["Original", "Original"]);
  assert.equal((await call("preferences", { renew: true })).renew, true);
});

test("the computer stays awake only while an agent works on its own", { timeout: 30000, skip: process.platform !== "linux" }, async t => {
  const { mkdtemp, writeFile, readFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const bin = await mkdtemp(resolve("target/awake-test-"));
  const log = resolve(bin, "log");
  await writeFile(log, "");
  await writeFile(resolve(bin, "gnome-session-inhibit"), `#!/bin/sh\necho on >> '${log}'\ncat\necho off >> '${log}'\n`, { mode: 0o755 });
  const { work, agent, call, settle, stop } = await agentHost(t, {
    PATH: bin + ":" + process.env.PATH, XDG_CURRENT_DESKTOP: "GNOME",
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "session"]),
  });
  const reaches = async text => { while (await readFile(log, "utf8") !== text) await delay(50); };
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Night" });
  await agent("connect", { provider: "codex" });
  await settle();
  await agent("prompt", { body: "wait", model: "small" });
  await reaches("on\n");
  await call("preferences", { awake: false });
  await reaches("on\noff\n");
  await call("preferences", { awake: true });
  await reaches("on\noff\non\n");
  stop();
  await reaches("on\noff\non\noff\n");
});

test("the conversation's agent suggests a name and a commit message without touching the conversation", { timeout: 30000 }, async t => {
  const { execFileSync } = await import("node:child_process");
  const { writeFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { data, work, agent, call, settle } = await connectLocal(t, "session");
  const { projects } = await call("workspace", { action: { type: "load" } });
  const { folder } = projects[0];
  await settle();
  assert.equal(await call("brief", { kind: "title", folder }, 403), "profileUnavailable");
  // A note that was only saved stays on this computer.
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  db.exec("INSERT INTO messages(chat,body) SELECT id,'Private note' FROM chats");
  db.close();
  assert.equal(await call("brief", { kind: "title", folder }, 403), "profileUnavailable");
  await work();
  await agent("prompt", { body: "Hello", model: "small" });
  await settle();
  const before = await work();
  assert.deepEqual(await call("brief", { kind: "title", folder }), { text: "Short name" });
  await call("brief", { kind: "title", folder: folder + "x" }, 409);
  const git = (...args) => execFileSync("git", args, { cwd: folder });
  git("init", "-q");
  for (const file of ["a.txt", ".env"]) await writeFile(resolve(folder, file), "one\n");
  git("add", ".");
  git("-c", "user.name=T", "-c", "user.email=t@example.invalid", "commit", "-qm", "Start");
  await call("brief", { kind: "commit", folder }, 400);
  await writeFile(resolve(folder, ".env"), "KEY=hidden-value\n");
  await writeFile(resolve(folder, "a.txt"), "two\n");
  assert.deepEqual(await call("brief", { kind: "commit", folder }), { text: "Describe a.txt" });
  git("mv", "-f", ".env", "config.txt");
  assert.deepEqual(await call("brief", { kind: "commit", folder }), { text: "Describe nothing" });
  assert.deepEqual(await work(), before);
  assert.equal((await agent("status")).turns, 1);

  const other = await agentHost(t, { BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs")]) });
  await other.work();
  await other.work({ type: "add", name: "Demo", folder: null, shared: false });
  await other.work({ type: "newChat", title: "Agent" });
  await other.agent("connect");
  assert.equal((await other.settle()).phase, "ready");
  const { folder: place } = (await other.call("workspace", { action: { type: "load" } })).projects[0];
  await other.agent("prompt", { body: "Hello" });
  await other.settle();
  assert.equal(await other.call("brief", { kind: "title", folder: place }, 403), "forbidden");
});

test("cloning publishes only a complete checkout and never replaces a folder", { skip: process.platform === "win32", timeout: 20000 }, async t => {
  const { mkdtemp, writeFile, mkdir, readdir, readFile, rm } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const { setTimeout: delay } = await import("node:timers/promises");
  const base = await mkdtemp(resolve("target/clone-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: base });
  git("init", "-q", "-b", "main", "seed");
  await writeFile(resolve(base, "seed/readme"), "ok");
  git("-C", "seed", "add", "readme");
  git("-C", "seed", "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "commit", "-qm", "base");
  git("clone", "-q", "--bare", "seed", "bare");
  await writeFile(resolve(base, "git"), `#!/bin/sh
test "$6" = -- && test "$GIT_TERMINAL_PROMPT" = 0 || exit 1
case "$7" in
  */slow) sleep 2 ;;
  */missing) echo "repository not found" >&2; exit 1 ;;
esac
export PATH="$ORIGINAL_PATH" GIT_ALLOW_PROTOCOL=file
exec git clone -q -- "$BASE/bare" "$8"
`, { mode: 0o755 });
  await writeFile(resolve(base, "gh"), "#!/bin/sh\necho owner/demo\n", { mode: 0o755 });
  const env = { PATH: base + ":" + process.env.PATH, ORIGINAL_PATH: process.env.PATH, BASE: base };
  let host = await agentHost(t, env);
  const clone = (type, args, status) => host.call("clone", { type, ...args }, status);
  const { root: folder, repos } = await clone("options");
  assert.deepEqual(repos, ["owner/demo"]);
  const start = (address, name = "demo", status) => clone("start", { address, name, folder }, status);
  for (const address of ["ext::x", "-x/y", "file:///tmp/a", "./a", "/abc", "../a", "https://x:y@host/a", "https://token@host/a", "ssh://git:token@host/a", "https://host/a?token=x"])
    assert.equal(await start(address, "demo", 400), "invalid");
  const done = async () => {
    for (;;) {
      const { result } = await clone("status");
      if (result) return result;
      await delay(25);
    }
  };
  const slow = await start("git@host:org/slow");
  await clone("cancel", slow);
  assert.deepEqual(await done(), { error: "cancelled" });
  assert.deepEqual(await readdir(folder), []);
  await start("ssh://git@host/org/missing");
  assert.deepEqual(await done(), { error: "missing" });
  assert.deepEqual(await readdir(folder), []);
  await start("owner/demo");
  const { project } = await done();
  assert.ok(project);
  assert.equal(await readFile(resolve(folder, "demo/readme"), "utf8"), "ok");
  assert.equal(await start("owner/demo", "demo", 409), "duplicate");
  await start("owner/slow", "race");
  await mkdir(resolve(folder, "race"));
  assert.deepEqual(await done(), { error: "duplicate" });
  assert.deepEqual(await readdir(resolve(folder, "race")), []);
  await start("owner/slow", "interrupted");
  await host.crash();
  const data = host.data;
  host = await agentHost(t, { ...env, BRAINCODE_DATA_DIR: data });
  assert.deepEqual((await host.call("workspace", { action: { type: "load" } })).projects.map(p => p.id), [project]);
});

test("without a project the first message gets a private folder that survives restart and moves", { timeout: 20000 }, async t => {
  const { resolve } = await import("node:path");
  const { readdir, writeFile, readFile } = await import("node:fs/promises");
  const env = { BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "session"]) };
  let host = await agentHost(t, env);
  const data = host.data;
  const group = { project: -1, chat: null };
  const load = () => host.call("workspace", { action: { type: "load" } });
  await host.work({ type: "load" }, group);
  await assert.rejects(readdir(resolve(data, "conversations")), { code: "ENOENT" });
  const first = { id: crypto.randomUUID(), body: "Hello", files: [{ name: "note.txt", mime: "text/plain", data: "Note" }] };
  const action = { type: "newChat", first, title: first.body };
  await host.work(action);
  const { chat, chats, repository } = await load();
  const { folder } = chats[0];
  assert.equal(repository, false);
  assert.deepEqual(await readdir(folder), []);
  assert.equal((await host.call("workspace", { action, ...group })).chat, chat);
  assert.equal(await host.call("workspace", { action: { type: "add", name: "Reuse", shared: true, folder } }, 403), "forbidden");
  await host.agent("connect", { provider: "codex" });
  assert.equal((await host.settle()).phase, "ready");
  await host.work();
  await host.agent("prompt", { provider: "codex", body: first.body, files: first.files, model: "small", draft_version: 1 });
  await host.settle();
  await writeFile(resolve(folder, "sample.txt"), "kept");
  assert.equal((await host.call("files", { folder, path: "sample.txt", hidden: false })).text, "kept");
  await host.crash();
  host = await agentHost(t, { ...env, BRAINCODE_DATA_DIR: data });
  assert.equal((await host.work({ type: "load" }, { ...group, chat })).length, 2);
  assert.equal((await load()).chats[0].folder, folder);
  await host.work({ type: "add", name: "Target", folder: null, shared: false });
  const target = await load();
  await host.work({ type: "moveChat", destination: target.project, keep: false }, { ...group, chat });
  assert.equal((await load()).project, target.project);
  assert.deepEqual(await readdir(target.projects[0].folder), []);
  assert.equal(await readFile(resolve(folder, "sample.txt"), "utf8"), "kept");
  const create = async () => {
    await host.work({ type: "newChat", title: "Note", first: { note: true, body: "Note", files: [], id: crypto.randomUUID() } }, group);
    return (await load()).chats[0];
  };
  const empty = await create(), saved = await create();
  assert.notEqual(empty.folder, saved.folder);
  await writeFile(resolve(saved.folder, "keep"), "local");
  await host.work({ type: "removeChat" });
  assert.equal(await readFile(resolve(saved.folder, "keep"), "utf8"), "local");
  await host.work({ type: "removeChat" }, { ...group, chat: empty.id });
  await assert.rejects(readdir(empty.folder), { code: "ENOENT" });
  assert.deepEqual((await load()).projects.map(p => p.id), [target.project]);
});

test("GitHub inbox validates shared origins, pages and isolates repository errors", {
  skip: process.platform === "win32" && "Uses a POSIX fixture executable",
}, async t => {
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const root = await mkdtemp(resolve("target/inbox-test-"));
  await writeFile(resolve(root,"gh"), `#!/usr/bin/env node
    import fs from "node:fs";
    const { variables:v, query } = JSON.parse(fs.readFileSync(0,"utf8"));
    if (v.name === "private") process.exit(4);
    if (v.name === "limited") { console.error("rate limit exceeded secret"); process.exit(1); }
    if (v.name === "bad") process.exit(1);
    if (v.number) {
      const item = {number:v.number,body:"<script>bad()</script> [click](javascript:evil())"};
      console.log(JSON.stringify({data:{repository:{item}}})); process.exit(0);
    }
    if (!query.includes("first:50")) process.exit(2);
    const items = { nodes:[{number:v.cursor ? 51 : 1,title:"<script>evil()</script>"}],
      pageInfo:{hasNextPage:!v.cursor,endCursor:"next"} };
    console.log(JSON.stringify({data:{viewer:{login:"me"},repository:{items}}}));
  `, { mode:0o755 });
  const { work, call } = await agentHost(t,{PATH:root + ":" + process.env.PATH});
  await work();
  const repos = [];
  for (const name of ["bad","private","limited","ok","ok"]) {
    const folder = resolve(root,"project" + repos.length);
    execFileSync("git",["init","-q",folder]);
    execFileSync("git",["-C",folder,"remote","add","origin","git@github.com:demo/" + name + ".git"]);
    await work({type:"add",name:"Test " + repos.length,folder,shared:false});
    const repo = await call("github/origin",{folder});
    repos.push(repo);
    const input = {folder,repo,issues:false,state:"OPEN"};
    if (name !== "ok") {
      assert.equal(await call("github/list",input,503),{bad:"git",private:"ghLogin",limited:"ghRate"}[name]);
      continue;
    }
    const detail = await call("github/detail",{...input,number:1});
    assert.equal(detail.body,"<script>bad()</script> [click](javascript:evil())");
    await call("github/changes",{...input,number:1,page:1,single:false,commit:"../other"},400);
    const page = (await call("github/list",input)).repository.items;
    assert.equal(page.nodes[0].title,"<script>evil()</script>");
    assert.equal((await call("github/list",{...input,cursor:page.pageInfo.endCursor})).repository.items.nodes[0].number,51);
    await call("github/list",{...input,repo:"demo/other"},409);
  }
  assert.equal(new Set(repos).size,4);
});

test("GitHub actions guard local files, pin merges and never replay uncertain comments", {
  skip: process.platform === "win32" && "Uses POSIX fixture executables",
}, async t => {
  const { mkdtemp, writeFile, readFile } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { execFileSync } = await import("node:child_process");
  const { randomUUID } = await import("node:crypto");
  const root = await mkdtemp(resolve("target/gh-actions-"));
  const folder = resolve(root,"repo");
  const git = (...args) => execFileSync("git",["-C",folder,...args],{encoding:"utf8"}).trim();
  execFileSync("git",["init","-q","-b","main",folder]);
  git("remote","add","origin","https://github.com/demo/example.git");
  git("-c","user.name=Test","-c","user.email=test@example.invalid","-c","commit.gpgsign=false","commit","--allow-empty","-m","start");
  const head = git("rev-parse","HEAD");
  git("update-ref","refs/pull/7/head",head);
  const log = resolve(root,"log");
  await writeFile(log,"");
  await writeFile(resolve(root,"git"),`#!/usr/bin/env node
    import {spawnSync} from "node:child_process";
    const args=process.argv.slice(2);
    if(args.includes("fetch")) {
      if(!args.includes("origin"))process.exit(1);
      args[args.indexOf("origin")]=process.cwd();
    }
    process.exit(spawnSync("git",args,{stdio:"inherit",env:{...process.env,PATH:process.env.TEST_PATH}}).status ?? 1);
  `,{mode:0o755});
  await writeFile(resolve(root,"gh"),`#!/usr/bin/env node
    import fs from "node:fs";
    const input=JSON.parse(fs.readFileSync(0,"utf8"));
    if(process.argv.includes("graphql")) {
      const pullRequest={state:"OPEN",headRefOid:process.env.TEST_HEAD,isDraft:false,mergeStateStatus:"CLEAN"};
      console.log(JSON.stringify({data:{repository:{squashMergeAllowed:true,pullRequest}}}));
    } else {
      fs.appendFileSync(process.env.TEST_LOG,JSON.stringify({args:process.argv.slice(2),input})+"\\n");
      if(input.body==="uncertain") process.exit(1);
      if(input.body==="own") { console.error("gh: Can not approve your own pull request (HTTP 422)"); process.exit(1); }
      console.log(JSON.stringify({id:99,merged:true,state:input.state}));
    }
  `,{mode:0o755});
  const {call,work} = await agentHost(t,{PATH:root+":"+process.env.PATH,TEST_PATH:process.env.PATH,TEST_HEAD:head,TEST_LOG:log});
  await work();
  await work({type:"add",name:"Demo",folder,shared:false});
  const send = (action,extra={},status=200) => call("github/action",{
    folder,repo:"demo/example",number:7,issues:false,body:"",id:randomUUID(),confirmed:true,action,head,...extra,
  },status);
  await writeFile(resolve(folder,"dirty"),"keep");
  assert.equal(await send("checkout",{},409),"dirtyWorktree");
  const checkout = await send("worktree");
  assert.equal(await readFile(resolve(folder,"dirty"),"utf8"),"keep");
  assert.equal(execFileSync("git",["-C",checkout.folder,"rev-parse","HEAD"],{encoding:"utf8"}).trim(),head);
  git("add","dirty");
  git("-c","user.name=Test","-c","user.email=test@example.invalid","-c","commit.gpgsign=false","commit","-m","save changes");
  assert.deepEqual(await send("checkout"),{folder:null});
  assert.equal(git("rev-parse","HEAD"),head);
  assert.match(git("branch","--show-current"),/^pr-7-/);
  await send("merge",{method:"squash"},400);
  await send("merge",{method:"merge",again:true},403);
  assert.equal(await send("merge",{method:"squash",head:"a".repeat(40),again:true},409),"changedBranch");
  await send("approve",{issues:true},400);
  await send("comment",{body:"no",confirmed:false},400);
  assert.equal(await readFile(log,"utf8"),"");
  const pending = {id:randomUUID(),issues:true,body:"uncertain"};
  assert.deepEqual(await send("comment",pending),{uncertain:true});
  assert.deepEqual(await send("comment",pending),{uncertain:true});
  const body = "--- $(echo bad)\n<script>evil()</script>";
  for (const action of ["review","approve","changes"]) assert.deepEqual(await send(action,{body}),{uncertain:false});
  await send("close",{issues:true});
  await send("reopen");
  await send("merge",{method:"squash",again:true});
  const writes=(await readFile(log,"utf8")).trim().split("\n").map(line=>JSON.parse(line));
  assert.equal(writes.length,7);
  assert.equal(await send("approve",{body:"own"},403),"ghRefused");
  assert.equal(writes[0].args.includes("repos/demo/example/issues/7/comments"),true);
  assert.equal(writes[1].args.includes(body),false);
  assert.deepEqual(writes[1].input,{event:"COMMENT",body,commit_id:head});
  assert.deepEqual(writes.at(-1).input,{sha:head,merge_method:"squash"});
});

test("shared skills copy safely and reach the first regular turn only", async t => {
  const { mkdtemp, mkdir, writeFile, readFile, symlink, truncate } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const home = await mkdtemp(resolve("target/collection-"));
  const log = resolve(home, "log");
  const { work, call, agent, settle, data } = await agentHost(t, {
    HOME: home, USERPROFILE: home, CODEX_HOME: resolve(home, "codex"), CLAUDE_CONFIG_DIR: resolve(home, "claude"),
    COMPARE_LOG: log, BRAINCODE_CLAUDE: JSON.stringify([process.execPath, resolve("scripts/fixture-claude.mjs")]),
  });
  await work();
  await work({ type: "add", name: "Example", folder: null, shared: false });
  await work({ type: "newChat", title: "Test" });
  const { projects: [{ folder }] } = await call("workspace", { action: { type: "load" } });
  const dir = resolve(home, "codex/skills");
  const pack = async (root, text) => {
    await mkdir(root, { recursive: true });
    await writeFile(resolve(root, "SKILL.md"), "---\ndescription: " + text + "\n---\nInstructions");
  };
  const source = resolve(dir, "inspect");
  await pack(source, "Review");
  await writeFile(resolve(source, "guide"), "Original");
  await pack(resolve(dir, "same"), "Shared");
  await pack(resolve(folder, ".agents/skills/same"), "Local");
  await pack(resolve(dir, "hidden"), "Disabled");
  const collection = (type, args, status) => call("collection", { type, ...args }, status);
  if (process.platform !== "win32") {
    await symlink(source, resolve(dir, "linked"));
    await pack(resolve(dir, "unsafe"), "Unsafe");
    await symlink(resolve(source, "guide"), resolve(dir, "unsafe/link"));
    await collection("copy", { name: "unsafe", source: resolve(dir, "unsafe"), replace: false }, 400);
  }
  const found = await collection("discover");
  if (process.platform !== "win32") assert.equal(found.find(s => s.name === "linked").source, source);
  for (const name of ["inspect", "same", "hidden"]) {
    await collection("copy", { name, source: found.find(s => s.name === name).source, replace: false });
  }
  await collection("copy", { name: "inspect", source, replace: false }, 409);
  await truncate(resolve(source, "guide"), 17000000);
  await collection("copy", { name: "inspect", source, replace: true }, 400);
  assert.equal(await readFile(resolve(data, "skills/inspect/guide"), "utf8"), "Original");
  await call("skills", { folder, action: { type: "everywhere", name: "hidden", enabled: false } });
  await agent("connect", { provider: "claude", access: "read" });
  assert.equal((await settle()).phase, "ready");
  for (const body of ["First", "Second"]) {
    await agent("prompt", { body });
    assert.equal((await settle()).phase, "ready");
    await work();
  }
  const [[, first], [, second]] = (await readFile(log, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.match(first, /Review/);
  assert.match(first, /Local/);
  assert.doesNotMatch(first, /Shared|Disabled/);
  assert.equal(second, "Second");
  await collection("remove", { name: "inspect", confirmed: false }, 400);
  await collection("remove", { name: "inspect", confirmed: true });
  assert.match(await readFile(resolve(source, "SKILL.md"), "utf8"), /Review/);
});

test("MCP imports hide credentials, isolate sessions and require one approval per tool", { timeout: 30000 }, async t => {
  const { mkdtemp, writeFile, readFile, readdir } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const home = await mkdtemp(resolve("target/mcp-test-"));
  const peer = name => JSON.stringify([process.execPath, resolve("scripts/fixture-" + name + ".mjs"), "mcp"]);
  const { data, work, call, agent, settle, approval, crash } = await agentHost(t, {
    HOME: home, USERPROFILE: home, CODEX_HOME: home, CLAUDE_CONFIG_DIR: home, TEST_REF: "variable-sentinel",
    BRAINCODE_CLAUDE: peer("claude"), BRAINCODE_CODEX: peer("codex"), BRAINCODE_ACP: peer("agent"), BRAINCODE_COPILOT: peer("agent"),
  });
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Tools" });
  const { projects: [{ folder }] } = await call("workspace", { action: { type: "load" } });
  const mcp = async (input, status) => {
    const response = await call("mcp", { folder, ...input }, status);
    assert.doesNotMatch(JSON.stringify(response), /hidden-sentinel|variable-sentinel/);
    return response;
  };
  const typed = { type: "save", edit: false, confirmed: false, hidden: [],
    config: { name: "private", url: "https://example.invalid/mcp", values: { Authorization: "hidden-sentinel" } } };
  await mcp(typed, 400);
  await mcp({ ...typed, confirmed: true, config: { ...typed.config, url: "http://example.invalid/mcp" } }, 400);
  const [stored] = await mcp({ ...typed, confirmed: true });
  assert.equal(stored.values.Authorization, null);
  await mcp({ ...typed, edit: true, hidden: ["Authorization"], config: { name: "private", url: "https://other.invalid/mcp" } }, 400);
  await mcp({ type: "remove", name: "private", confirmed: true });
  const original = JSON.stringify({ mcpServers: { docs: { command: process.execPath, args: [resolve("scripts/fixture-mcp.mjs"), "serve"],
    env: { TEST_TOKEN: "hidden-sentinel", REF: "${TEST_REF}" } } } });
  await writeFile(resolve(home, ".claude.json"), original);
  await writeFile(resolve(home, "config.toml"), '[mcp_servers.remote]\nurl = "https://example.invalid/mcp"\n[mcp_servers.remote.http_headers]\nX-Auth = "hidden-sentinel"\n');
  const { items: [docs, remote] } = await mcp({ type: "discover" });
  assert.equal(remote.values["X-Auth"], null);
  assert.equal(docs.values.TEST_TOKEN, null);
  const { source, ...config } = docs;
  delete config.values.TEST_TOKEN;
  const save = { type: "save", source, config, edit: false, hidden: ["TEST_TOKEN"], confirmed: false };
  await mcp(save, 400);
  assert.equal((await mcp({ ...save, confirmed: true }))[0].enabled, false);
  assert.equal(await readFile(resolve(home, ".claude.json"), "utf8"), original);
  const set = action => mcp({ type: "set", action: { name: "docs", ...action } });
  await agent("connect", { provider: "claude", access: "ask" });
  assert.equal((await settle()).phase, "ready");
  await agent("disconnect");
  assert.equal((await set({ type: "project", value: "on" }))[0].enabled, true);
  assert.equal((await set({ type: "everywhere", enabled: true }))[0].project, null);
  assert.equal((await set({ type: "project", value: "off" }))[0].enabled, false);
  await set({ type: "project", value: "default" });
  await agent("connect", { provider: "claude", access: "read" });
  assert.equal((await settle()).phase, "ready");
  await agent("disconnect");
  await mcp({ type: "save", config: { name: "remote", url: remote.url }, source: remote.source,
    hidden: ["X-Auth"], confirmed: true, edit: false });
  await set({ type: "everywhere", name: "remote", enabled: true });
  await mcp({ type: "save", config: { name: "missing", command: process.execPath, values: { KEY: "${BRAINCODE_FIXTURE_ABSENT}" } },
    hidden: [], confirmed: false, edit: false });
  await set({ type: "everywhere", name: "missing", enabled: true });
  for (const provider of ["claude", "codex", "acp", "copilot"]) {
    const access = provider === "acp" ? "ask" : "edit";
    await agent("connect", { provider, access });
    const state = await settle();
    assert.equal(state.phase, "ready", provider + " " + state.error);
    assert.deepEqual(state.mcp_warnings, provider === "claude" ? [["missing", "variable"]] :
      [["missing", "variable"], ["remote", "unsupported"]]);
    assert.ok(!(await readdir(data)).some(n => /^mcp-.*json$/.test(n)));
    await work();
    await agent("prompt", { body: "mcp", access });
    const request = await approval();
    assert.equal(request.title, "docs · lookup");
    assert.deepEqual(JSON.parse(request.detail), { page: 7 });
    assert.equal(request.repeats, false);
    await agent("decide", { id: request.id, allow: true });
    assert.equal((await settle()).phase, "ready", provider);
    const history = await work();
    assert.doesNotMatch(JSON.stringify(history), /hidden-sentinel|variable-sentinel/);
    assert.match(history.at(-1).body, /accept|approved/);
    if (provider === "claude") {
      await agent("prompt", { body: "mcp", access });
      const second = await approval();
      await agent("decide", { id: second.id, allow: false });
      assert.equal((await settle()).phase, "ready");
      assert.match((await work()).at(-1).body, /decline/);
    }
    await agent("disconnect");
  }
  await mcp({ type: "save", config: { name: "foreign", command: process.execPath }, edit: false, hidden: [], confirmed: false });
  await set({ type: "everywhere", name: "foreign", enabled: true });
  await agent("connect", { provider: "claude", access: "ask" });
  assert.equal((await settle()).error, "mcpIsolation");
  assert.ok(!(await readdir(data)).some(n => /^mcp-.*json$/.test(n)));
  await crash();
  const orphan = resolve(data, "mcp-0000000000001234.json");
  await writeFile(orphan, "hidden-sentinel", { mode: 0o600 });
  const restarted = await agentHost(t, { HOME: home, USERPROFILE: home, BRAINCODE_DATA_DIR: data });
  await restarted.work();
  await assert.rejects(readFile(orphan), { code: "ENOENT" });
});

test("idle completion previews host-wide exclusions, settles once and respects undo", async t => {
  const { resolve } = await import("node:path");
  const { DatabaseSync } = await import("node:sqlite");
  const { work, data, call } = await agentHost(t);
  await work();
  await work({ type: "add", name: "Idle", folder: null, shared: false });
  const db = new DatabaseSync(resolve(data, "workspace.sqlite3"));
  t.after(() => db.close());
  const idle = (type, days, previous, status) => call("idle", { type, days, previous }, status);
  assert.deepEqual(await idle("load"), { days: 0, count: 0 });
  await idle("save", 91, 0, 400);
  await idle("preview", 0, undefined, 400);
  const cases = ["eligible", "pinned", "exempt", "snoozed", "draft", "files", "queue",
    "schedule", "archived", "running", "child", "recent", "agent", "window", "split", "other window",
    "archived project", "automation", "new empty", "old empty", "settled"];
  for (const title of cases) db.prepare("INSERT INTO chats(project,title) VALUES(1,?)").run(title);
  db.exec(`
    INSERT INTO projects(name,folder,shared,archived) VALUES('Archived','.',0,1);
    UPDATE chats SET project=2 WHERE id=17;
    UPDATE chats SET archived=1 WHERE id=9;
    UPDATE chats SET parent=10 WHERE id=11;
    UPDATE idle_since SET since=1 WHERE chat!=19;
    INSERT INTO messages(id,chat,body,created) SELECT id,id,title,1 FROM chats WHERE id NOT IN (19,20);
    UPDATE messages SET created=unixepoch() WHERE chat=12;
    INSERT INTO agent_replies(message,status,updated) VALUES(10,'running',1),(13,'complete',unixepoch());
    INSERT INTO organization VALUES(2,1,0),(3,0,1);
    INSERT INTO shelf VALUES(4,'snoozed',4,unixepoch()+86400),(21,'settled',21,NULL);
    INSERT INTO drafts VALUES(5,'.',1,'draft','[]'),(6,'.',1,'','[{}]');
    INSERT INTO followups(chat,folder,batch,provider,access,body,file_count,position,files)
      VALUES(7,'.',0,'codex','read','queued',0,0,'[]');
    INSERT INTO schedules(project,chat,name,body,provider,access,days,time,enabled)
      VALUES(1,8,'paused','fixture','codex','read',1,'12:00',0);
    INSERT INTO schedule_runs(schedule,chat,status) VALUES(1,18,'starting');
  `);
  const window = "a".repeat(36);
  await call("activity", { window, open: [14,15] });
  await call("activity", { window: "b".repeat(36), open: [16], hidden: true });
  const done = () => db.prepare("SELECT chat FROM shelf WHERE kind='settled' ORDER BY chat").all().map(r => r.chat);
  assert.equal((await idle("preview", 3)).count, 2);
  assert.deepEqual(done(), [21]);
  assert.equal((await idle("save", 3, 0)).count, 2);
  assert.deepEqual(done(), [1,20,21]);
  assert.equal((await idle("load")).days, 3);
  await idle("save", 0, 0, 409);
  await work({ type: "load" }, { project: 1, chat: 1 });
  await work({ type: "shelve", kind: null });
  assert.equal((await idle("preview", 1)).count, 0);
  db.exec("UPDATE idle_since SET since=unixepoch()-86401 WHERE chat=1");
  assert.equal((await idle("preview", 1)).count, 1);
  assert.equal((await idle("preview", 90)).count, 0);
  await call("activity", { window, open: [] });
  assert.equal((await idle("preview", 3)).count, 2);
  await idle("save", 0, 3);
  assert.deepEqual(done(), [20,21]);
  await work({ type: "load" }, { project: 1, chat: 20 });
  await work({ type: "message", body: "Back" });
  const { chats } = await call("workspace", { action: { type: "load" } });
  assert.equal(chats.find(c => c.id === 20).shelf, undefined);
  assert.equal(chats.length, cases.length);
});

test("quota continuation reserves one switch, preserves access and drains the queue in order", {timeout:20000}, async t => {
  const { resolve } = await import("node:path");
  const { mkdtemp, readFile } = await import("node:fs/promises");
  const { DatabaseSync } = await import("node:sqlite");
  const data = await mkdtemp(resolve("target/continuation-"));
  const log = resolve(data, "prompts");
  const { agent, work, settle, call } = await agentHost(t, {
    BRAINCODE_DATA_DIR:data, COMPARE_LOG:log,
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "quota"]),
    BRAINCODE_CLAUDE: JSON.stringify([process.execPath, resolve("scripts/fixture-claude.mjs")]),
  });
  await work();
  await work({type:"add",name:"Limits",folder:null,shared:false});
  await work({type:"newChat",title:"Interrupted"});
  await agent("connect",{provider:"codex",access:"read"});
  await settle();
  await agent("prompt",{body:"Original"});
  await settle();
  const db = new DatabaseSync(resolve(data,"workspace.sqlite3"));
  const columns = "chat,folder,batch,provider,model,effort,access,plan,files,file_count,profile,objective";
  for (const i of [1,2]) db.exec(`INSERT INTO followups(${columns},body,position) SELECT ${columns},'Next ${i}',${i} FROM followups LIMIT 1`);
  db.close();
  assert.equal((await work()).length,2);
  const inspect = async () => {
    const s=await agent("inspect",{profile:"codex",model:null});
    return {profile:"codex",previous:s.selected,continuation:{expected:s.selection_version,model:null,
      target:s.alternatives.find(a=>a.provider==="claude"),queue:s.queue.map(r=>r.id),access:"edit",plan:false,summary:"Reviewed summary"}};
  };
  const input=await inspect();
  await agent("continueQuota",{...input,continuation:{...input.continuation,summary:"token=unsafe"}},409);
  assert.equal((await agent("status")).selected,"codex");
  // The requests may arrive in either order, but only one may win.
  const presses=await Promise.allSettled([1,2].map(()=>agent("continueQuota",input)));
  const won=presses.filter(p=>p.status==="fulfilled");
  assert.equal(won.length,1);
  assert.equal(won[0].value.access,"read");
  assert.equal(presses.find(p=>p.status==="rejected").reason.actual,409);
  for (;;) {
    const status=await settle();
    if (!status.queue.length) break;
    assert.equal(status.error,null);
  }
  assert.equal((await work()).length,8);
  const prompts=(await readFile(log,"utf8")).trim().split("\n").map(line=>JSON.parse(line)[1]);
  assert.equal(prompts.shift(),"Original");
  assert.match(prompts[0],/do not repeat finished work[\s\S]*Reviewed summary[\s\S]*Current request\nOriginal$/);
  assert.deepEqual(prompts.slice(1),["Next 1","Next 2"]);
  await work({type:"newChat",title:"Draft"});
  const {projects}=await call("workspace",{action:{type:"load"}});
  const folder=projects[0].folder;
  await call("draft",{folder,body:"Held",version:0,files:[]});
  const draft=await inspect();
  Object.assign(draft.continuation,{body:"Held",draft_version:1,summary:""});
  assert.equal((await agent("continueQuota",draft)).access,"ask");
  await settle();
  assert.equal((await call("draft",{folder})).body,"");
  assert.equal((await work()).length,2);
  await agent("continueQuota",draft,409);
});

test("quota connection failure preserves the session, draft and queue", {timeout:20000}, async t => {
  const { resolve } = await import("node:path");
  const { agent, work, settle, call } = await agentHost(t, {
    BRAINCODE_CODEX: JSON.stringify([process.execPath, resolve("scripts/fixture-codex.mjs"), "quota"]),
    BRAINCODE_CLAUDE: JSON.stringify([process.execPath, resolve("scripts/fixture-claude.mjs"),"--mode","fail"]),
  });
  await work();
  await work({type:"add",name:"Limits",folder:null,shared:false});
  await work({type:"newChat",title:"Offline"});
  await agent("connect",{provider:"codex",access:"read"});
  await settle();
  await agent("prompt",{body:"Original"});
  await settle();
  await work();
  const {projects}=await call("workspace",{action:{type:"load"}});
  const folder=projects[0].folder;
  await call("draft",{folder,version:0,body:"Later",files:[]});
  const s=await agent("inspect",{profile:"codex",model:null});
  await agent("continueQuota",{profile:"codex",previous:s.selected,continuation:{expected:s.selection_version,model:null,
    target:s.alternatives.find(a=>a.provider==="claude"),queue:s.queue.map(r=>r.id),access:"edit",plan:false,summary:"Reviewed summary"}},409);
  const after=await agent("status");
  assert.deepEqual(after.queue,s.queue);
  assert.equal(after.selected,"codex");
  assert.equal(after.session,s.session);
  assert.equal((await call("draft",{folder})).body,"Later");
  assert.equal((await work()).length,2);
});

test("usage import needs owner consent and keeps only unique counters across reloads", { timeout: 20000 }, async t => {
  const { mkdtemp, mkdir, writeFile, appendFile, readFile, rename } = await import("node:fs/promises");
  const { resolve } = await import("node:path");
  const { setTimeout: delay } = await import("node:timers/promises");
  const { DatabaseSync } = await import("node:sqlite");
  const home = await mkdtemp(resolve("target/history-test-"));
  const claude = resolve(home, "config"), codex = resolve(home, "cli");
  const { call, data, work, agent, settle } = await agentHost(t, {
    HOME:home, USERPROFILE:home, CLAUDE_CONFIG_DIR:claude, CODEX_HOME:codex,
    BRAINCODE_CODEX:JSON.stringify([process.execPath,resolve("scripts/fixture-codex.mjs")])
  });
  const secret = "private-usage-marker";
  const dir = resolve(claude, "projects", secret);
  await mkdir(dir, { recursive:true });
  const path = resolve(dir, "one.jsonl");
  const timestamp = new Date(Date.now()-10000).toISOString();
  const reply = (output, id="a") => JSON.stringify({ type:"assistant", timestamp, sessionId:secret,
    requestId:secret, branch:secret, title:secret, message:{id, model:"claude-sonnet-4-6", content:secret,
      usage:{ input_tokens:2, cache_read_input_tokens:3, cache_creation_input_tokens:5,
        cache_creation:{ephemeral_1h_input_tokens:1,ephemeral_5m_input_tokens:4},output_tokens:output }}})+"\n";
  await writeFile(path, reply(2)+reply(7));
  await writeFile(resolve(dir,"resumed.jsonl"), reply(7));
  const history = (action,grants) => call("usage-history",{action,grants});
  const run = async () => {
    let status=await history("start");
    while (status.running) { await delay(10); status=await history("status"); }
    return status;
  };
  const daily = async (native=false) => (await call("usage",{days:7,native})).daily;
  assert.deepEqual(await run(),{grants:null,running:false,files:0,total:0,bytes:0,skipped:0});
  await history("save",{claude:true,codex:false});
  assert.equal((await run()).files,2);
  const [first]=await daily();
  assert.deepEqual([first.input,first.cached,first.writes,first.hour,first.output,first.turns],[10,3,5,1,7,1]);
  assert.deepEqual(await daily(true),[]);
  assert.equal((await run()).bytes,0);
  const empty = reply(0,"local").replace(/(_tokens":)\d+/g,"$10");
  await appendFile(path, "bad\n"+empty+reply(3,"b"));
  assert.equal((await run()).bytes,4+empty.length+reply(3,"b").length);
  await writeFile(path,"{");
  await run();
  assert.equal((await daily())[0].turns,2);
  await rename(path,resolve(dir,"old.txt"));
  await writeFile(path,reply(4,"c"));
  await run();
  assert.equal((await daily())[0].turns,3);
  const context = id => [{type:"session_meta",payload:{id}}, {type:"turn_context",payload:{model:"gpt-5.4",cwd:secret}}];
  const step = (input,n) => ({type:"event_msg",timestamp:new Date(Date.parse(timestamp)+n).toISOString(),
    payload:{type:"token_count",info:{total_token_usage:{input_tokens:input,cached_input_tokens:0,cache_write_input_tokens:input/4,output_tokens:1}}}});
  for (const [folder,id,events] of [["sessions","one",[step(4,1),step(4,2),step(8,3)]],
    ["archived_sessions","fork",[step(4,1),step(4,2),step(8,3),step(4,4)]],
    ["sessions","test-thread",[step(504,5)]]]) {
    await mkdir(resolve(codex,folder),{recursive:true});
    await writeFile(resolve(codex,folder,id+".jsonl"), [...context(id),...events].map(x=>JSON.stringify(x)+"\n").join(""));
  }
  await work();
  await work({type:"add",name:"Import",folder:null,shared:false});
  await work({type:"newChat",title:"Test"});
  await agent("connect",{provider:"codex",access:"read"});
  assert.equal((await settle()).phase,"ready");
  await history("save",{codex:true,claude:false});
  assert.equal((await run()).files,3);
  const rows = await daily();
  assert.equal(rows.filter(x=>x.provider==="codex").reduce((n,r)=>n+r.input,0),12);
  assert.equal(rows.filter(x=>x.provider==="codex").reduce((n,r)=>n+r.writes,0),3);
  assert.ok(!JSON.stringify(rows).includes(secret));
  const db=new DatabaseSync(resolve(data,"workspace.sqlite3"),{readOnly:true});
  for (const table of ["history_usage","history_cursor","native_session"]) {
    assert.ok(!JSON.stringify(db.prepare("SELECT * FROM "+table).all()).includes(secret));
  }
  db.close();
  await history("delete");
  assert.deepEqual((await run()).grants,{codex:false,claude:false});
  assert.deepEqual(await daily(),[]);
  assert.equal(await readFile(path,"utf8"),reply(4,"c"));
});

test("Claude billing follows the connection and unattended prompts stop before dispatch", { timeout: 25000 }, async t => {
  const { resolve } = await import("node:path");
  const { writeFile, mkdtemp, rm } = await import("node:fs/promises");
  const { setTimeout: delay } = await import("node:timers/promises");
  const dir = await mkdtemp(resolve("target/billing-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const account = resolve(dir, "account.json");
  const { work, agent, settle, call } = await agentHost(t, {
    ANTHROPIC_BASE_URL: "https://fixture.invalid",
    BRAINCODE_ACP: JSON.stringify([process.execPath, resolve("scripts/fixture-agent.mjs"), "check-env"]),
    BRAINCODE_CLAUDE: JSON.stringify([process.execPath, resolve("scripts/fixture-claude.mjs"), "--mode", "billing", "--account", account]),
  });
  await work();
  await work({ type: "add", name: "Demo", folder: null, shared: false });
  await work({ type: "newChat", title: "Billing" });
  async function connect(info) {
    await writeFile(account, JSON.stringify(info));
    await work();
    await agent("connect", { provider: "claude", access: "read" });
    return settle();
  }
  assert.equal((await connect({ apiProvider: "firstParty" })).error, "subscriptionRequired");
  const paid = await connect({ apiProvider: "firstParty", apiKeySource: "sentinel", subscriptionType: "pro" });
  assert.equal(paid.method, "API key");
  assert.ok(!JSON.stringify(paid).includes("sentinel"));
  const confirm = { profile: "claude", session: paid.session, method: paid.method };
  assert.equal(await agent("prompt", { body: "Cancelled" }, 409), "billingRequired");
  assert.deepEqual(await work(), []);
  await agent("confirmBilling", confirm);
  await agent("prompt", { body: "Confirmed" });
  assert.equal((await settle()).limits.length, 0);
  await agent("disconnect");
  const cloud = await connect({ apiProvider: "bedrock" });
  assert.equal(cloud.method, "Amazon Bedrock");
  assert.equal(await agent("confirmBilling", confirm, 409), "stale");
  assert.equal(await agent("prompt", { body: "Changed" }, 409), "billingRequired");
  const { project, chat } = await call("workspace", { action: { type: "load" } });
  const [job] = await call("schedules", { type: "save", plan: { name: "Billing", project, chat, body: "Scheduled",
    provider: "claude", model: "default", access: "read", days: 127, time: "09:00", enabled: true } });
  await call("schedules", { type: "run", entry: [job.id, job.version] });
  for (;;) {
    const [item] = await call("schedules", { type: "list" });
    if (item.runs[0] && item.runs[0].status !== "starting") {
      assert.equal(item.runs[0].status, "billingRequired");
      break;
    }
    await delay(30);
  }
  await agent("disconnect");
  assert.equal((await connect({ apiProvider: "firstParty", subscriptionType: "pro" })).billing_required, false);
  await agent("disconnect");
  await work();
  await agent("connect", { provider: "acp", access: "read" });
  assert.equal((await settle()).phase, "ready");
});
