// @effect-diagnostics nodeBuiltinImport:off -- Codex waits on this hook for every tool call; it must start fast.
import * as NodeFS from "node:fs";

import { runBrainGuardCli } from "./brainGuardCli.ts";

export async function runBrainGuardCliProcess(argv: ReadonlyArray<string>) {
  const chunks: Array<Buffer> = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk));
  const result = runBrainGuardCli(argv, Buffer.concat(chunks).toString("utf8"), (file) => {
    try {
      return NodeFS.readFileSync(file, "utf8");
    } catch {
      return undefined;
    }
  });
  if (result.stderr !== "") process.stderr.write(result.stderr);
  process.exitCode = result.exitCode;
}
