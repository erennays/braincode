// Only the manual workflow may install. The local Linux path extracts both packages.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as wait } from "node:timers/promises";

const windows = process.platform === "win32";
const install = process.argv.includes("--install");
if (install) assert.equal(process.env.GITHUB_ACTIONS, "true");
else {
  assert.equal(process.platform, "linux");
  assert.equal(process.env.BRAINCODE_ISOLATED_DESKTOP, "1", "Run in a disposable HOME and XDG session");
}
const base = "http://127.0.0.1:4397";
const suffix = windows ? "x64-setup.exe" : "amd64.deb";
const platform = windows ? "windows-x86_64" : "linux-x86_64";
const read = path => readFileSync(path, "utf8");
const current = JSON.parse(read("desktop/tauri.conf.json")).version;
const patch = n => current.replace(/\d+$/, v => String(Number(v) + n));
const next = patch(1);
mkdirSync("target", { recursive: true });
const root = mkdtempSync(resolve("target/upgrade-"));
const data = join(root, "data");
const desktop = join(root, "desktop");
const key = join(root, "throwaway");
const cli = resolve("node_modules/@tauri-apps/cli/tauri.js");
const tauri = (...args) => execFileSync(process.execPath, [cli, ...args], {
  cwd: desktop, stdio: ["ignore", "ignore", "inherit"], env: { ...process.env, CARGO_TARGET_DIR: join(root, "target") },
});
const file = version => `BrainCode_${version}_${suffix}`;
function replace(path, search, replacement) {
  const original = read(join(root, path)).replaceAll("\r\n", "\n");
  const changed = original.replace(search, replacement);
  assert.notEqual(changed, original, path);
  writeFileSync(join(root, path), changed);
}

function build() {
  for (const path of ["host", "desktop", "web/reader.webmanifest", "dist", "Cargo.toml", "Cargo.lock", "LICENSE", "NOTICES.txt", "package.json"]) {
    cpSync(path, join(root, path), { recursive: true });
  }
  replace("dist/app.js", "https://api.github.com/repos/erennays/braincode/releases/latest", base + "/no-public-check");
  writeFileSync(join(root, "dist/app.js"), '\n;window.addEventListener("load",()=>fetch("/rehearsal-ready"));\n', { flag: "a" });
  tauri("signer", "generate", "--ci", "-w", key);
  // Adapt only this disposable copy. Exercise the real command up to the OS installer boundary.
  replace("desktop/src/main.rs", /let listener = match braincode::bind\(Some\("4318"\)\) \{[\s\S]*?\n                };/,
    'let listener = braincode::bind(Some("4397"))?;');
  replace("desktop/src/main.rs", "app.manage(host.clone());", `
    app.manage(host.clone());
    let handle = app.handle().clone();
    std::thread::spawn(move || {
        let dir = braincode::DesktopHost::data_dir().unwrap();
        loop {
            std::thread::sleep(std::time::Duration::from_millis(100));
            let Ok(version) = std::fs::read_to_string(dir.join("request")) else {continue};
            std::fs::remove_file(dir.join("request")).unwrap();
            if version == "exit" {handle.exit(0); break;}
            if let Err(error) = tauri::async_runtime::block_on(update::install_update(handle.clone(),version)) {
                std::fs::write(dir.join("refusal"),error).unwrap();
            }
        }
    });`);
  replace("host/lib.rs", "let assets = Router::new()", `let assets = Router::new()
    .route("/rehearsal-ready", get(async || {
        std::fs::write(folders::data_dir().unwrap().join("ready"), b"ready").unwrap();
        "ok"
    }))
    .route("/latest.json", get(async || std::fs::read(folders::data_dir().unwrap().join("manifest")).unwrap()))
    .route("/download/{tag}/{name}", get(async || std::fs::read(folders::data_dir().unwrap().join("package")).unwrap()))`);
  replace("desktop/src/update.rs", "https://github.com/erennays/braincode/releases/download/", base + "/download/");
  replace("desktop/src/update.rs", /fn install_package\([\s\S]*?\n}\n/, `fn install_package(bytes: Vec<u8>, _: tauri_plugin_updater::Update) -> Result<(), &'static str> {
    std::fs::write(braincode::DesktopHost::data_dir().unwrap().join("verified"), bytes).map_err(|_| "install")
}
`);
  for (const version of [current, next]) {
    // The host and trial read Cargo's version independently of Tauri's bundle version.
    if (version !== current) {
      for (const path of ["Cargo.toml", "desktop/Cargo.toml"]) replace(path, `version = "${current}"`, `version = "${version}"`);
      for (const name of ["braincode", "braincode-desktop"]) {
        replace("Cargo.lock", `name = "${name}"\nversion = "${current}"`, `name = "${name}"\nversion = "${version}"`);
      }
    }
    const config = { version, plugins: { updater: { endpoints: [base + "/latest.json"],
      pubkey: read(key + ".pub").trim(), dangerousInsecureTransportProtocol: true, requireSignedVersion: true } } };
    writeFileSync(join(root, "override.json"), JSON.stringify(config));
    tauri("build", "--ci", "--config", join(root, "override.json"), "--", "--locked");
    const output = join(root, "target/release/bundle", windows ? "nsis" : "deb", file(version));
    cpSync(output, join(root, file(version)));
    tauri("signer", "sign", "-f", key, "--app-version", version, join(root, file(version)));
  }
  rmSync(key);
}

const installed = windows ? join(process.env.LOCALAPPDATA, "BrainCode", "braincode-desktop.exe") : "/usr/bin/braincode-desktop";
const executable = install ? installed : join(root, "extract/usr/bin/braincode-desktop");
const dbPath = join(data, "workspace.sqlite3");
const request = join(data, "request");
const refusal = join(data, "refusal");
const verified = join(data, "verified");
const run = (command, ...args) => execFileSync(command, args, { stdio: "inherit", timeout: 180000 });
function apply(path) {
  if (!install) run("dpkg-deb", "-x", path, join(root, "extract"));
  else if (windows) run(path, "/S");
  else run("sudo", "dpkg", "-i", path);
  assert.ok(existsSync(executable));
}

async function until(check, description) {
  const deadline = Date.now() + 60000;
  while (!await check()) {
    if (Date.now() > deadline) throw Error("Timed out waiting for " + description);
    await wait(100);
  }
}

async function launch(version, exercise) {
  const ready = join(data, "ready");
  rmSync(ready, { force: true });
  const app = spawn(executable, [], { stdio: "inherit", env: { ...process.env, BRAINCODE_DATA_DIR: data } });
  const exited = once(app, "exit");
  try {
    await until(async () => {
      assert.equal(app.exitCode, null, "Unexpected exit");
      if (!existsSync(ready)) return false;
      const response = await fetch(base + "/api/host", { signal: AbortSignal.timeout(3000) }).catch(() => null);
      if (!response?.ok) return false;
      assert.equal((await response.json()).version, version);
      return true;
    }, version);
    await exercise();
    await until(() => app.exitCode !== null, "desktop shutdown");
    assert.equal(app.exitCode, 0);
  } finally {
    if (app.exitCode === null && app.signalCode === null) app.kill();
    await exited;
  }
}

let selection = {};
async function workspace(type, params = {}) {
  const response = await fetch(base + "/api/workspace", { method: "POST",
    headers: { origin: base, "content-type": "application/json", "x-braincode-client": "web" },
    body: JSON.stringify({ ...selection, action: { type, ...params } }) });
  const snapshot = await response.json();
  assert.equal(response.status, 200, JSON.stringify(snapshot));
  const { project, chat, revision } = snapshot;
  selection = { project, chat, revision };
  return snapshot;
}

function inspect(path) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA quick_check").get().quick_check, "ok");
    assert.equal(db.prepare("PRAGMA foreign_key_check").get(), undefined);
    assert.equal(db.prepare("SELECT name FROM projects WHERE id=?").get(selection.project).name, "Orchard");
    assert.equal(db.prepare("SELECT title FROM chats WHERE id=? AND project=?").get(selection.chat, selection.project).title, "Harvest");
    return db.prepare("PRAGMA user_version").get().user_version;
  } finally { db.close(); }
}

async function rehearse() {
  mkdirSync(data);
  const first = join(root, file(current));
  const second = join(root, file(next));
  const bytes = readFileSync(second);
  const signature = read(second + ".sig").trim();
  apply(first);
  let schema;
  await launch(current, async () => {
    await workspace("load");
    await workspace("root", { folder: root });
    await workspace("add", { name: "Orchard", folder: null, shared: false });
    await workspace("newChat", { title: "Harvest" });
    schema = inspect(dbPath);
    assert.ok(schema > 0);
    for (const test of ["tampered", "wrong-version", "valid"]) {
      const version = test === "wrong-version" ? patch(2) : next;
      const payload = Buffer.from(bytes);
      if (test === "tampered") payload[0] ^= 1;
      writeFileSync(join(data, "package"), payload);
      writeFileSync(join(data, "manifest"), JSON.stringify({ version, platforms: {
        [platform]: { signature, url: base + "/download/v" + version + "/" + file(version) },
      } }));
      writeFileSync(request + ".tmp", version);
      renameSync(request + ".tmp", request);
      await until(() => existsSync(verified) || (existsSync(refusal) && read(refusal)), test);
      if (test !== "valid") {
        assert.ok(!existsSync(verified));
        assert.equal(read(refusal), "download");
        rmSync(refusal);
        console.log("Rejected", test);
      } else assert.ok(!existsSync(refusal), existsSync(refusal) ? read(refusal) : "");
    }
  });
  assert.ok(readFileSync(verified).equals(bytes));
  const update = join(data, file(next));
  renameSync(verified, update);
  apply(update);
  await launch(next, async () => {
    const before = selection;
    const view = await workspace("load");
    assert.equal(view.projects.find(p => p.id === before.project)?.name, "Orchard");
    assert.equal(view.chats.find(c => c.id === before.chat)?.title, "Harvest");
    writeFileSync(request, "exit");
  });
  assert.equal(inspect(dbPath), schema);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const trial = db.prepare("SELECT * FROM update_trial").get();
  db.close();
  assert.equal(trial.state, "verified");
  assert.equal(trial.previous, current);
  assert.equal(trial.target, next);
  const backup = join(data, "backups", trial.backup);
  assert.equal(inspect(backup), schema);
  const saved = readFileSync(backup + "-desktop" + (windows ? ".exe" : ""));
  assert.ok(createHash("sha256").update(saved).digest().equals(trial.digest));
  console.log(`Verified ${current} → ${next}, project, conversation, schema ${schema}, database and executable backups`);
}

try {
  if (install) assert.ok(!existsSync(installed), "Requires an empty runner");
  build();
  try {
    await rehearse();
  } finally {
    if (install && existsSync(installed)) {
      if (windows) run(join(process.env.LOCALAPPDATA, "BrainCode/uninstall.exe"), "/S");
      else run("sudo", "dpkg", "-r", "brain-code");
      await until(() => !existsSync(installed), "removal");
    }
  }
  inspect(dbPath);
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
