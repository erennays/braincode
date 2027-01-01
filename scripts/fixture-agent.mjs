// A local ACP test peer. It never reads project files or contacts a provider. Recovery fixtures log method names and the notes fixture writes a sample file.
import { spawn } from "node:child_process";
let mcp;
let ignoreCancel = false;
import { createInterface } from "node:readline";
import { appendFileSync, writeFileSync } from "node:fs";

const send = payload => console.log(JSON.stringify({ jsonrpc: "2.0", ...payload }));
const sessionId = "fixture";
// Provider launchers append their own arguments, which select the matching profile.
const args = process.argv.slice(2);
if (args.includes("check-env") && process.env.ANTHROPIC_BASE_URL) process.exit(1);
if (args.join(" ") === "usage --json") {
  console.log(JSON.stringify({command:{quota:{groups:[{name:"Gemini",buckets:[
    {id:"gemini-5h",remaining_fraction:0.75,reset_time:new Date(Date.now()+3600000).toISOString()}
  ]}]}}}));
  process.exit(0);
}
const asyncQuestions = args.includes("async-questions");
const recovery = args.includes("recover") || args.includes("reject-load");
const antigravity = args.includes("acp");
const copilot = args.includes("--acp");
if (antigravity && !args.includes("--sandbox")) process.exit(7);
if (copilot && !args.includes("unsafe") && args.includes("--available-tools") && args.slice(args.indexOf("--available-tools")).join() !== "--available-tools,view,grep,glob") process.exit(8);
const select = (id, category, currentValue, values) => ({
  id, category, type: "select", name: id, currentValue, options: values.map(value => ({ value, name: value })),
});
let level = "high";
let model = "small";
let pending;
let count = 0;
const modePrefix = "https://agentclientprotocol.com/protocol/session-modes#";
let mode = modePrefix + "agent";
const config = () => ({
  configOptions: copilot ? [
    ...(args.includes("no-plan") ? [] : [select("mode", "mode", mode, [modePrefix + "agent", modePrefix + "plan"])]),
    select("allow_all", "permissions", args.includes("unsafe") || (args.includes("relax") && mode.endsWith("#plan")) ? "on" : "off", ["off", "on"])] : args.includes("no-default-model") ? [{
    category: "model", type: "select", id: "engine", name: "Model", currentValue: null,
    options: [{ value: "small", name: "Small" }, { value: "large", name: "Large" }],
  }] : [{
    category: "model", type: "select", id: "engine", name: "Model", currentValue: model,
    options: [{ value: "small", name: "Small" }, { value: "large", name: "Large" }],
  }, ...antigravity ? [
    select("depth", "thought_level", level, model === "small" ? ["low", "high"] : ["high", "max"]),
    select("mode", "mode", args.includes("unsafe") ? "auto" : "default", ["default", "auto"]),
  ] : []],
});
const calls = {
  run: { title: "Run tests", kind: "execute", rawInput: { command: "make test" } },
  note: { title: "Edit note.md", kind: "edit", locations: [{ path: process.cwd() + "/Projects/note.md" }] },
  patch: { title: "Edit a.txt", kind: "edit", locations: [{ path: process.cwd() + "/a.txt" }],
    content: [{ type: "diff", path: process.cwd() + "/a.txt", oldText: "old", newText: "new" }] },
};
const work = [];
const update = (toolCallId, sessionUpdate, rest) => send({
  method: "session/update", params: { sessionId, update: { toolCallId, sessionUpdate, ...rest } },
});
function call(id) {
  update(id, "tool_call", { ...calls[id], status: "pending" });
  send({ id, method: "session/request_permission", params: { sessionId, toolCall: { toolCallId: id, ...calls[id] }, options: [
    { optionId: "always", name: "Always", kind: "allow_always" }, { optionId: "yes", name: "Yes", kind: "allow_once" },
    { optionId: "no", name: "No", kind: "reject_once" }] } });
}
const chunk = (text, sessionUpdate = "agent_message_chunk", target = sessionId) => send({
  method: "session/update",
  params: { sessionId: target, update: { sessionUpdate, content: { type: "text", text } } },
});
for await (const line of createInterface({ input: process.stdin })) {
  const { method, params, id, result, error } = JSON.parse(line);
  if (recovery && method) appendFileSync("calls.log", method + "\n");
  if (method === "initialize") {
    if (Object.keys(params.clientCapabilities).length) process.exit(1);
    if (args.includes("slow-init")) await new Promise(resolve => setTimeout(resolve, 350));
    send({ id, result: { protocolVersion: 1, agentInfo: {name:"fixture",version:"1.2.3"}, agentCapabilities: antigravity ? { promptCapabilities: { image: true } } : { loadSession: recovery, _meta: { braincode: { asyncQuestions } } } } });
  } else if (method === "session/load") {
    if (!recovery || params.sessionId !== sessionId || params.cwd !== process.cwd()) process.exit(11);
    if (args.includes("reject-load")) process.exit(12);
    chunk("Replayed history must not be saved");
    send({ id, result: config() });
  } else if (method === "session/new") {
    if (args.includes("mcp")) mcp = params.mcpServers.find(s => s.name === "docs");
    if (params.cwd !== process.cwd() || (!mcp && params.mcpServers.length)) process.exit(2);
    if (args.includes("auth-error")) {
      send({ id, error: { code: -32000, message: "secret-token-xyz" } });
      continue;
    }
    send({ id, result: { sessionId, ...config() } });
    send({ method: "session/update", params: { sessionId, update: {
      sessionUpdate: "available_commands_update", availableCommands: [{ name: "inspect", description: "Inspect a change" }],
    } } });
  } else if (method === "session/set_config_option") {
    if (copilot && params.configId === "mode") {
      if (!args.join(" ").includes("--disable-builtin-mcps --deny-tool write shell --available-tools view grep glob")) process.exit(10);
      if (!args.includes("ignore-mode")) mode = params.value;
    } else if (params.configId === "engine") model = params.value;
    else if (antigravity && params.configId === "depth") level = params.value;
    else process.exit(3);
    send({ id, result: config() });
  } else if (method === "session/prompt") {
    if (params.sessionId !== sessionId) process.exit(4);
    pending = id;
    const text = params.prompt[0].text;
    if (text === "mcp") {
      await (await import("./fixture-mcp.mjs")).invoke(mcp);
      chunk("approved");
      send({ id, result: { stopReason: "end_turn" } });
      continue;
    }
    if (text.startsWith("tree-")) {
      ignoreCancel = text === "tree-force";
      // Claude Code runs each shell command in its own session.
      for (const detached of [false, true]) spawn(process.execPath, ["-e", `
        setInterval(() => require("node:fs").appendFileSync(process.argv[1], "."), 30);
        setTimeout(() => process.exit(), 8000);
      `, process.env.TREE_LOG], { stdio: "ignore", detached });
      chunk("Tree started");
      continue;
    }
    if (copilot && mode.endsWith("#plan") !== text.startsWith("Planning only.")) process.exit(11);
    if (text === "exit") process.exit(5);
    if (text === "chunk-then-exit") {
      chunk("Last words before drop");
      process.exit(5);
    }
    if (text === "corrupt-json") {
      chunk("Partial before garbage");
      process.stdout.write("{not valid json\n");
      continue;
    }
    send({ method: "session/update", params: { sessionId, update: { sessionUpdate: "usage_update", used: 450, size: 2048 } } });
    send({ method: "session/update", params: { sessionId: "elsewhere", update: { sessionUpdate: "usage_update", used: 2, size: 10 } } });
    chunk("Private test content", "agent_thought_chunk");
    chunk("Unrelated", "agent_message_chunk", "elsewhere");
    if (params.prompt[1]) chunk(`${params.prompt[1].mimeType} ${text} `);
    chunk(`Turn ${++count} (${antigravity ? model + "/" + level : model}) `);
    if (text === "Ask in parallel") {
      const params = { sessionId, promptId: id, questions: [{ id: "scope", question: "Which module?" }] };
      send({ id: "old", method: "_braincode/askAsync", params: { ...params, promptId: id - 1 } });
      send({ id: "async", method: "_braincode/askAsync", params });
      chunk("Independent work finished.");
    } else if (text.endsWith("\n\nwatch notes")) {
      writeFileSync("during.bin", "first");
    } else if (text.endsWith("\n\nnotes")) {
      writeFileSync("stray.bin", "x");
      call("note");
    } else if (text === "work") call("run");
    else if (text !== "wait") {
      send({ id: "check", method: "session/request_permission", params: {
        sessionId, toolCall: { toolCallId: "op", title: "Operation" },
        options: [{ optionId: "ok", name: "Allow", kind: "allow_once" }],
      } });
    }
  } else if (id === "old" && error?.code === (asyncQuestions ? -32602 : -32601)) {
    continue;
  } else if (id === "async") {
    if (!asyncQuestions && error?.code !== -32601) process.exit(13);
    if (args.includes("exit-after-answer")) process.exit(5);
    chunk(asyncQuestions ? "Using " + result.answers.scope.answers[0] : "Unsupported");
    send({ id: pending, result: { stopReason: "end_turn" } });
  } else if (["note", "run", "patch"].includes(id)) {
    const allowed = result.outcome.optionId === "yes";
    if (!allowed && result.outcome.optionId !== "no" && result.outcome.outcome !== "cancelled") process.exit(9);
    work.push(allowed ? "accept" : "decline");
    update(id, "tool_call_update", { status: allowed ? "completed" : "failed",
      ...id === "run" && allowed ? { content: [{ type: "content", content: { type: "text", text: "2 passed" } }] } : {} });
    if (id === "note") call("run");
    else if (id === "run") call("patch");
    else {
      chunk(work.splice(0).join());
      send({ id: pending, result: { stopReason: "end_turn" } });
    }
  } else if (id === "check" && result?.outcome?.outcome === "cancelled") {
    send({ id: "unsupported", method: "terminal/create", params: { sessionId, command: "test" } });
  } else if (id === "unsupported" && error?.code === -32601) {
    chunk("✓");
    send({ id: pending, result: { stopReason: "end_turn" } });
  } else if (method === "session/cancel") {
    if (ignoreCancel) continue;
    send({ id: pending, result: { stopReason: "cancelled" } });
  } else {
    process.exit(6);
  }
}
