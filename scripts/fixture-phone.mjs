import { readFileSync, writeFileSync } from "node:fs";

const [file, ...args] = process.argv.slice(2);
const mode = readFileSync(file, "utf8");
const dns = "computer.example.invalid";
if (args.join(" ") === "status --json") {
  if (mode === "timeout") setInterval(() => {}, 1000);
  else if (mode === "large") console.log("x".repeat(1100000));
  else console.log(JSON.stringify({
    BackendState: mode === "offline" ? "NeedsLogin" : "Running",
    CertDomains: mode === "cert" ? [] : [dns], Self: { DNSName: dns + "." },
  }));
} else if (args.join(" ") === "serve status --json") {
  const TCP = { 443: { HTTPS: true } };
  if (mode !== "free") TCP[8443] = { HTTPS: true };
  if (mode === "busy") TCP[8444] = TCP[8445] = { HTTPS: true };
  console.log(JSON.stringify({ TCP }));
} else if (args.length === 3 && args[0] === "serve" && /^--https=844[345]$/.test(args[1])
    && /^http:\/\/127\.0\.0\.1:\d+$/.test(args[2])) {
  if (mode === "denied") { console.error("Access denied"); process.exit(1); }
  writeFileSync(file + ".json", JSON.stringify({ pid: process.pid, target: args[2] }));
  console.log("Available within your tailnet:\nhttps://" + dns + ":" + args[1].split("=")[1] + "/");
  const timer = setInterval(() => {
    if (readFileSync(file, "utf8") === "exit") clearInterval(timer);
  }, 50);
} else process.exit(2);
