import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as wait } from "node:timers/promises";

// --install changes the machine. It is meant for disposable CI runners.
const install = process.argv.includes("--install");
const windows = process.platform === "win32";
const { version } = JSON.parse(readFileSync("desktop/tauri.conf.json", "utf8"));
for (const manifest of ["Cargo.toml", "desktop/Cargo.toml"]) {
  assert.equal(readFileSync(manifest, "utf8").match(/^version = "(.+)"$/m)?.[1], version, `${manifest} version`);
}
mkdirSync("target", { recursive: true });
const scratch = mkdtempSync(resolve("target/package-test-"));

async function launch(command, args) {
  const app = spawn(command, args, {
    detached: !windows,
    env: {
      ...process.env,
      BRAINCODE_DATA_DIR: join(scratch, "data"),
      ...(!windows && { HOME: scratch, XDG_DATA_HOME: join(scratch, "share"), XDG_CACHE_HOME: join(scratch, "cache") }),
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  try {
    const [line] = await once(createInterface({ input: app.stdout }), "line", { signal: AbortSignal.timeout(60000) });
    const url = line.match(/http:\/\/127\.0\.0\.1:\d+\/$/)?.[0];
    assert.ok(url, line);
    const get = path => fetch(new URL(path, url), { signal: AbortSignal.timeout(10000) });
    assert.equal((await (await get("/api/host")).json()).version, version);
    assert.equal((await get("/app.js")).status, 200);
    await wait(3000);
    assert.equal(app.exitCode, null, "The application closed after starting");
  } finally {
    if (app.exitCode === null) {
      const exited = once(app, "exit");
      if (windows) execFileSync("taskkill", ["/PID", String(app.pid), "/T", "/F"]);
      else process.kill(-app.pid);
      await exited;
    }
  }
}

if (process.platform === "linux") {
  const arch = { x64: "amd64", arm64: "arm64" }[process.arch];
  const file = resolve(`target/release/bundle/deb/BrainCode_${version}_${arch}.deb`);
  const field = name => execFileSync("dpkg-deb", ["-f", file, name], { encoding: "utf8" }).trim();
  // The earlier application is packaged as "braincode". This name must stay different.
  assert.equal(field("Package"), "brain-code");
  assert.equal(field("Version"), version);
  assert.match(field("Depends"), /xdg-utils/);
  assert.match(field("Depends"), /libwebkit2gtk-4\.1-0/);
  const root = join(scratch, "root");
  execFileSync("dpkg-deb", ["-x", file, root]);
  const entry = readFileSync(join(root, "usr/share/applications/BrainCode.desktop"), "utf8");
  assert.match(entry, /^Exec=braincode-desktop$/m);
  assert.match(entry, /^Categories=Development;$/m);
  for (const path of ["bin/braincode-desktop", "share/icons/hicolor/128x128/apps/braincode-desktop.png",
    "share/doc/brain-code/copyright", "share/doc/brain-code/NOTICES.txt"]) {
    assert.ok(existsSync(join(root, "usr", path)), path);
  }
  if (install) {
    const apt = (...args) => execFileSync("sudo", ["apt-get", ...args], { stdio: "inherit" });
    apt("install", "-y", "--no-install-recommends", file);
    await launch("xvfb-run", ["-a", "/usr/bin/braincode-desktop"]);
    apt("remove", "-y", "brain-code");
    assert.ok(!existsSync("/usr/bin/braincode-desktop"));
  }
} else if (windows) {
  const file = resolve(`target/release/bundle/nsis/BrainCode_${version}_${process.arch}-setup.exe`);
  assert.ok(existsSync(file), file);
  if (install) {
    const folder = join(process.env.LOCALAPPDATA, "BrainCode");
    const executable = join(folder, "braincode-desktop.exe");
    execFileSync(file, ["/S"], { timeout: 180000 });
    assert.ok(existsSync(executable), executable);
    await launch(executable, []);
    execFileSync(join(folder, "uninstall.exe"), ["/S"], { timeout: 60000 });
    // The uninstaller continues from a temporary copy after this process returns.
    for (let left = 60; existsSync(executable) && left; left--) await wait(500);
    assert.ok(!existsSync(executable), "The uninstaller left the application behind");
  }
} else {
  throw Error("Installers are built for Linux and Windows only");
}
if (install) assert.ok(existsSync(join(scratch, "data")), "Removing the application must keep its data");
rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
console.log(`BrainCode ${version} package passed${install ? " install, start and removal" : " content"} checks`);
