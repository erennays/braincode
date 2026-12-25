import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const cargo = JSON.parse(execFileSync("cargo", ["metadata", "--locked", "--format-version=1"]));
const npm = JSON.parse(readFileSync("package-lock.json", "utf8"));
const notices = new Map();
const lines = [
  "# Third-party software",
  "",
  "Locked dependencies include build tools and optional platform packages. See [license texts](NOTICES.txt) for the Rust and web runtime notices.",
  "",
  "| Source | Component | Version | License |",
  "| --- | --- | --- | --- |",
];

function add(source, name, version, license, directory) {
  if (!license) throw Error("Missing license for " + name);
  lines.push(`| ${source} | ${name} | ${version} | ${license} |`);
  if (!directory) return;
  const files = readdirSync(directory).filter(file => /^(license|notice|copying|unlicense)/i.test(file));
  if (!files.length) throw Error("Missing notice for " + name);
  for (const file of files.sort()) {
    const text = readFileSync(join(directory, file), "utf8").replaceAll("\r\n", "\n").trim();
    if (!notices.has(text)) notices.set(text, []);
    notices.get(text).push(name + " " + version + " / " + file);
  }
}

for (const pkg of cargo.packages) {
  if (pkg.source) add("Cargo", pkg.name, pkg.version, pkg.license, dirname(pkg.manifest_path));
}
for (const [path, pkg] of Object.entries(npm.packages)) {
  if (!path) continue;
  add("npm", path.split("node_modules/").at(-1), pkg.version, pkg.license, pkg.dev ? null : path);
}
add("CI", "actions/checkout", "7.0.1", "MIT");
add("CI", "actions/setup-node", "7.2.0", "MIT");
writeFileSync("THIRD_PARTY.md", lines.join("\n") + "\n");
writeFileSync("NOTICES.txt", Array.from(notices, ([body, packages]) =>
  packages.join("\n") + "\n\n" + body + "\n").join("\n----------------------------------------\n\n"));
