// A provider-side client and a tiny offline stdio server for the same test.
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { once } from "node:events";
import assert from "node:assert/strict";

export async function invoke({ command, args, env }) {
  const fields = Array.isArray(env) ? Object.fromEntries(env.map(({ name, value }) => [name, value])) : env;
  assert.equal(fields.TEST_TOKEN, undefined);
  const relay = spawn(command, args, { env: { ...process.env, ...fields }, stdio: ["pipe", "pipe", "inherit"] });
  try {
    const lines = createInterface({ input: relay.stdout });
    relay.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "lookup", arguments: { page: 7 } } }) + "\n");
    const [line] = await once(lines, "line");
    assert.equal(JSON.parse(line).result.content[0].text, "[hidden]");
  } finally { relay.stdin.end(); }
}

if (process.argv[2] === "serve") {
  assert.equal(process.env.TEST_TOKEN, "hidden-sentinel");
  assert.equal(process.env.REF, "variable-sentinel");
  for await (const line of createInterface({ input: process.stdin })) {
    const { id } = JSON.parse(line);
    console.log(JSON.stringify({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: process.env.TEST_TOKEN }] } }));
  }
}
