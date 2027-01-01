import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const version = process.env.VERSION;
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
for (const path of ["Cargo.toml", "desktop/Cargo.toml"]) {
  assert.equal(readFileSync(path, "utf8").match(/^version = "(.+)"$/m)?.[1], version, path);
}
for (const path of ["desktop/tauri.conf.json", "package.json", "package-lock.json"]) {
  const pkg = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(pkg.version, version, path);
  if (path === "package-lock.json") assert.equal(pkg.packages[""].version, version, path);
}
