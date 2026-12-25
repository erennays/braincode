import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { get } from "node:http";
import { createInterface } from "node:readline";
import test from "node:test";

test("the built host serves the UI and rejects unknown hosts and paths", { timeout: 15000 }, async t => {
  const executable = process.platform === "win32" ? "braincode.exe" : "braincode";
  const host = spawn("./target/debug/" + executable, {
    env: { ...process.env, BRAINCODE_PORT: "0" },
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
  assert.equal((await fetch(url + "/Cargo.toml")).status, 404);
  const [blocked] = await once(get(url, { headers: { Host: "external.invalid" } }), "response");
  blocked.resume();
  assert.equal(blocked.statusCode, 403);
});
