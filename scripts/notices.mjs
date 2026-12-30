import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const cargo = JSON.parse(execFileSync("cargo", ["metadata", "--locked", "--format-version=1"], { maxBuffer: 32 * 1024 * 1024 }));
const npm = JSON.parse(readFileSync("package-lock.json", "utf8"));
const notices = new Map();
const lines = [
  "# Third-party software",
  "",
  "Locked dependencies include build tools and optional platform packages. See [notices](NOTICES.txt) for bundled license files and source references where a crate omits a standalone license file.",
  "",
  "| Source | Component | Version | License |",
  "| --- | --- | --- | --- |",
];

function add(source, name, version, license, directory) {
  if (!license) throw Error("Missing license for " + name);
  lines.push(`| ${source} | ${name} | ${version} | ${license} |`);
  if (!directory) return;
  const files = readdirSync(directory).filter(file => /^(licen[cs]e|notice|copying|unlicense)/i.test(file));
  if (!files.length) {
    // This npm release carries the MIT notice in source headers only.
    if (source === "npm" && name === "qrcode-generator" && version === "2.0.4" && license === "MIT") {
      const mit = readFileSync("LICENSE", "utf8").replaceAll("\r\n", "\n").split("Permission is hereby granted")[1];
      const copyright = ["qrcode.mjs", "qrcode.d.ts"].map(file =>
        readFileSync(join(directory, "dist", file), "utf8").match(/Copyright \(c\) \d+ Kazuhiko Arase/)[0]);
      notices.set("MIT License\n\n" + copyright.join("\n") + "\n\nPermission is hereby granted" + mit.trimEnd(), [name + " " + version]);
      return;
    }
    if (source !== "Cargo") throw Error("Missing notice for " + name);
    const details = `Declared license: ${license}\nPackage: https://crates.io/crates/${name}/${version}`;
    notices.set(details, [name + " " + version]);
    return;
  }
  for (const file of files.sort()) {
    const text = readFileSync(join(directory, file), "utf8").replaceAll("\r\n", "\n").replace(/[ \t]+$/gm, "").trim();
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
add("Cargo", "SQLite (bundled)", "3.55.0", "Public domain (https://sqlite.org/copyright.html)");
// The logo paths in web/Logo.tsx are copied, so npm never installs this package.
const logoLicense = readFileSync("scripts/lobehub-icons.LICENSE", "utf8").trim();
lines.push("| Copied | @lobehub/icons-static-svg (provider logos) | 1.107.0 | MIT |");
notices.set(logoLicense + "\n\nThe provider names and logos belong to their respective owners. BrainCode shows them only to identify the agent you choose. Their use implies no affiliation or endorsement.", ["@lobehub/icons-static-svg 1.107.0 (provider logos)"]);
add("System", "agy CLI (optional, not bundled)", "Host installation", "Provider terms (https://antigravity.google/terms)");
add("System", "copilot CLI (optional, not bundled)", "Host installation", "Provider terms (https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features)");
add("System", "claude CLI (optional, not bundled)", "Host installation", "Provider terms (https://code.claude.com/docs/en/legal-and-compliance)");
add("System", "codex CLI (optional, not bundled)", "Host installation", "Apache-2.0 (https://github.com/openai/codex/blob/main/LICENSE)");
add("System", "Tailscale CLI (optional, not bundled)", "Host installation", "BSD-3-Clause (https://github.com/tailscale/tailscale/blob/main/LICENSE)");
add("System", "Git (optional, not bundled)", "Host installation", "GPL-2.0-only (https://git-scm.com/about)");
add("System", "libayatana-appindicator3-1", "Host installation", "LGPL-2.1 or LGPL-3.0");
add("System", "libwebkit2gtk-4.1-dev", "4.1 API", "LGPL and BSD (https://webkit.org/licensing-webkit/)");
add("System", "NSIS (Windows installer)", "Downloaded by Tauri CLI", "Zlib with bzip2 and CPL-1.0 compression modules (https://nsis.sourceforge.io/License)");
add("System", "nsis-tauri-utils (Windows installer)", "Downloaded by Tauri CLI", "Apache-2.0 (https://github.com/tauri-apps/nsis-tauri-utils)");
add("CI", "actions/checkout", "7.0.1", "MIT");
add("CI", "actions/setup-node", "7.2.0", "MIT");
writeFileSync("THIRD_PARTY.md", lines.join("\n") + "\n");
writeFileSync("NOTICES.txt", Array.from(notices, ([body, packages]) =>
  packages.join("\n") + "\n\n" + body + "\n").join("\n----------------------------------------\n\n"));
