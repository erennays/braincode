// A local ACP test peer. It never reads project files or contacts a provider.
import { createInterface } from "node:readline";

const send = payload => console.log(JSON.stringify({ jsonrpc: "2.0", ...payload }));
const sessionId = "fixture";
// Provider launchers append their own arguments, which select the matching profile.
const args = process.argv.slice(2);
const antigravity = args.includes("acp");
const copilot = args.includes("--acp");
if (antigravity && !args.includes("--sandbox")) process.exit(7);
if (copilot && args.slice(args.indexOf("--available-tools")).join() !== "--available-tools,view,grep,glob") process.exit(8);
const select = (id, category, currentValue, values) => ({
  id, category, type: "select", name: id, currentValue, options: values.map(value => ({ value, name: value })),
});
let level = "high";
let model = "small";
let pending;
let count = 0;
const config = () => ({
  configOptions: copilot ? [select("allow_all", "permissions", args.includes("unsafe") ? "on" : "off", ["off", "on"])] : [{
    category: "model", type: "select", id: "engine", name: "Model", currentValue: model,
    options: [{ value: "small", name: "Small" }, { value: "large", name: "Large" }],
  }, ...antigravity ? [
    select("depth", "thought_level", level, model === "small" ? ["low", "high"] : ["high", "max"]),
    select("mode", "mode", args.includes("unsafe") ? "auto" : "default", ["default", "auto"]),
  ] : []],
});
const chunk = (text, sessionUpdate = "agent_message_chunk", target = sessionId) => send({
  method: "session/update",
  params: { sessionId: target, update: { sessionUpdate, content: { type: "text", text } } },
});
for await (const line of createInterface({ input: process.stdin })) {
  const { method, params, id, result, error } = JSON.parse(line);
  if (method === "initialize") {
    if (Object.keys(params.clientCapabilities).length) process.exit(1);
    send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
  } else if (method === "session/new") {
    if (params.cwd !== process.cwd() || params.mcpServers.length) process.exit(2);
    send({ id, result: { sessionId, ...config() } });
  } else if (method === "session/set_config_option") {
    if (params.configId === "engine") model = params.value;
    else if (antigravity && params.configId === "depth") level = params.value;
    else process.exit(3);
    send({ id, result: config() });
  } else if (method === "session/prompt") {
    if (params.sessionId !== sessionId) process.exit(4);
    pending = id;
    const text = params.prompt[0].text;
    if (text === "exit") process.exit(5);
    chunk("Private test content", "agent_thought_chunk");
    chunk("Unrelated", "agent_message_chunk", "elsewhere");
    chunk(`Turn ${++count} (${antigravity ? model + "/" + level : model}) `);
    if (text !== "wait") {
      send({ id: "check", method: "session/request_permission", params: {
        sessionId, toolCall: { toolCallId: "op", title: "Operation" },
        options: [{ optionId: "ok", name: "Allow", kind: "allow_once" }],
      } });
    }
  } else if (id === "check" && result?.outcome?.outcome === "cancelled") {
    send({ id: "unsupported", method: "terminal/create", params: { sessionId, command: "test" } });
  } else if (id === "unsupported" && error?.code === -32601) {
    chunk("✓");
    send({ id: pending, result: { stopReason: "end_turn" } });
  } else if (method === "session/cancel") {
    send({ id: pending, result: { stopReason: "cancelled" } });
  } else {
    process.exit(6);
  }
}
