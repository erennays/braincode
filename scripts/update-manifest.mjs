import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const { version } = JSON.parse(readFileSync("desktop/tauri.conf.json", "utf8"));
const platforms = {};
for (const path of process.argv.slice(2)) {
  const name = basename(path);
  const target = name === `BrainCode_${version}_amd64.deb` ? "linux-x86_64"
    : name === `BrainCode_${version}_x64-setup.exe` ? "windows-x86_64" : null;
  if (!target || platforms[target]) throw Error("Unexpected or duplicate package: " + name);
  const signature = readFileSync(path + ".sig", "utf8").trim();
  platforms[target] = {
    signature,
    url: `https://github.com/erennays/braincode/releases/download/v${version}/${name}`,
  };
}
if (!Object.keys(platforms).length) throw Error("Pass signed installer paths");
writeFileSync(join("target", "latest.json"), JSON.stringify({ version, platforms }, null, 2) + "\n");
