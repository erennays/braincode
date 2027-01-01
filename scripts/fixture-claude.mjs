import { spawn } from "node:child_process";
// Offline stream-json peer for the local Claude adapter.
import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { readFileSync, statSync, appendFileSync, mkdirSync, writeFileSync } from "node:fs";

const mcp = process.argv.includes("--mcp-config");
for (const flag of ["--restricted", mcp ? "--setting-sources" : "--safe-mode", "--strict-mcp-config", "--replay-user-messages", "--no-session-persistence"]) {
  assert.ok(process.argv.includes(flag));
}
const flag = name => process.argv[process.argv.indexOf(name) + 1];
const reads = flag("--permission-mode") === "dontAsk";
assert.equal(flag("--tools"), reads ? "Read,Glob,Grep" : "Read,Glob,Grep,Edit,Write,Bash,AskUserQuestion");
if (!reads) assert.deepEqual([flag("--permission-mode"), flag("--permission-prompt-tool")], ["manual", "stdio"]);
let servers;
if (mcp) {
  assert.ok(!reads && !process.argv.includes("--safe-mode"));
  assert.equal(flag("--setting-sources"), "");
  assert.equal(process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS, "1");
  assert.equal(process.env.CLAUDE_CODE_DISABLE_AUTO_MEMORY, "1");
  assert.doesNotMatch(process.argv.join(" "), /hidden-sentinel|variable-sentinel/);
  const file = flag("--mcp-config");
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  servers = JSON.parse(readFileSync(file, "utf8")).mcpServers;
  assert.deepEqual(servers.remote, { type: "http", url: "https://example.invalid/mcp", headers: { "X-Auth": "hidden-sentinel" } });
  assert.equal(servers.docs.env.TEST_TOKEN, "hidden-sentinel");
  assert.equal(servers.docs.env.REF, "variable-sentinel");
}
const calls = {
  mcp: ["mcp__docs__lookup", { page: 7 }],
  run: ["Bash", { command: "make test", description: "Runs tests" }],
  note: ["Write", { file_path: process.cwd() + "/Projects/note.md", content: "x" }],
  patch: ["Edit", { file_path: process.cwd() + "/a.txt", old_string: "old", new_string: "new" }],
};
const work = [];
function call(id) {
  const [name, input] = calls[id];
  send({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id, name, input }] } });
  send({ type: "control_request", request_id: id, request: { subtype: "can_use_tool", tool_name: name, input, tool_use_id: id } });
}
const send = packet => console.log(JSON.stringify(packet));
const mode = process.argv.includes("--mode") ? process.argv[process.argv.indexOf("--mode") + 1] : null;
let model = "default";
let effort;
let busy = false;
for await (const line of createInterface({ input: process.stdin })) {
  const { type, request, request_id, message, uuid, response: answer } = JSON.parse(line);
  if (type === "control_response") {
    const id = answer.request_id;
    const allowed = answer.response.behavior === "allow";
    if (id === "questions") {
      assert.ok(allowed);
      const { answers, questions } = answer.response.updatedInput;
      assert.equal(questions.length, 1);
      send({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Selected " + answers["Which platforms?"] } } });
      send({ type: "result", subtype: "success", is_error: false });
      continue;
    }
    if (allowed) assert.deepEqual(answer.response.updatedInput, calls[id][1]);
    work.push(allowed ? "accept" : "decline");
    send({ type: "user", parent_tool_use_id: null, message: { content: [{ type: "tool_result", tool_use_id: id,
      is_error: !allowed, content: allowed ? [{ type: "text", text: "2 passed" }] : answer.response.message }] } });
    if (id === "note") call("run");
    else if (id === "run") call("patch");
    else {
      send({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: work.splice(0).join() } } });
      send({ type: "result", subtype: "success", is_error: false });
    }
    continue;
  }
  if (type === "control_request") {
    let response = {};
    if (request.subtype === "initialize") {
      if (mode === "billing") assert.equal(process.env.ANTHROPIC_BASE_URL, "https://fixture.invalid");
      if (mode === "fail") process.exit(1);
      if (mode === "hold") continue;
      const models = mode === "empty-models" ? []
        : mode === "no-default" ? [{ value: "sonnet", displayName: "Sonnet" }, { value: "opus", displayName: "Opus" }]
        : [{ value: "default" }, { value: "large", supportedEffortLevels: ["low", "high"] }];
      response = { commands: [{ name: "review", description: "Review changes" }, { name: "bad\ncommand" }, "review"],
        current_permission_mode: reads ? "dontAsk" : "default",
        account: mode === "billing" ? JSON.parse(readFileSync(flag("--account"), "utf8")) : { apiProvider: "firstParty", subscriptionType: "test", email: "private@example.invalid" },
        models };
    } else if (request.subtype === "mcp_status") {
      response = { mcpServers: Object.keys(servers).map(name => ({ name, status: "connected" })) };
      if (servers.foreign) response.mcpServers.push({ name: "other" });
    } else if (request.subtype === "set_model") {
      if (mode === "reject-model") {
        send({ type: "control_response", response: { subtype: "error", request_id, error: "model secret-err" } });
        continue;
      }
      model = request.model;
    }
    else if (request.subtype === "apply_flag_settings") effort = request.settings.effortLevel;
    else if (request.subtype === "interrupt") send({ type: "result", is_error: true });
    else assert.fail("Unknown control");
    send({ type: "control_response", response: { subtype: "success", request_id, response } });
  } else {
    assert.equal(type, "user");
    assert.equal(message.role, "user");
    if (busy) {
      assert.match(uuid, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
      const [{ text }] = message.content;
      const usage = { input_tokens: 10, output_tokens: 5 };
      const end = () => send({ type: "result", subtype: "success", is_error: false, usage });
      if (text === "Late") end();
      send({ type: "user", parent_tool_use_id: null, isReplay: true, uuid, message });
      send({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "text" } } });
      send({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "Heard " + text } } });
      if (text === "Late") {
        end();
        busy = false;
      }
      continue;
    }
    if (message.content[0].text === "mcp") {
      assert.ok(mcp);
      send({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: servers.docs.env.TEST_TOKEN } } });
      call("mcp");
      continue;
    }
    busy = message.content[0].text === "wait";
    if (process.env.COMPARE_LOG) appendFileSync(process.env.COMPARE_LOG, JSON.stringify([process.cwd(), message.content[0].text]) + "\n");
    if (message.content[0].text === "compare-stop") {
      // Each Claude shell command starts in a new session.
      spawn(process.execPath, ["-e", `
        setInterval(() => require("node:fs").appendFileSync(process.argv[1], "."), 30);
        setTimeout(() => process.exit(), 10000);
      `, process.env.COMPARE_LOG + ".beats"], { stdio: "ignore", detached: true });
      call("run");
      continue;
    }
    if (message.content[0].text === "Questions" && !reads) {
      send({ type: "control_request", request_id: "questions", request: {
        subtype: "can_use_tool", tool_name: "AskUserQuestion", input: { questions: [
          { question: "Which platforms?", header: "Targets", multiSelect: true, options: [{ label: "Linux" }, { label: "Windows" }] },
        ] },
      } });
      continue;
    }
    if (message.content[0].text === "AuthExpired") {
      send({ type: "result", subtype: "error_during_execution", is_error: true, error_code: "authentication_failed", result: "Bearer sk-ant-secret" });
      continue;
    }
    if (message.content[0].text === "Exhausted") {
      send({ type: "rate_limit_event", rate_limit_info: { status: "rejected", rateLimitType: "five_hour",
        resetsAt: Math.floor(Date.now() / 1000) + 3600 } });
      send({ type: "result", subtype: "error_during_execution", is_error: true });
      continue;
    }
    const text = model + "/" + effort + (message.content[0].type === "image" ? " image " + message.content[1].text : "");
    if (message.content[0].type === "image") assert.match(message.content[0].source.media_type, /^image\/(png|jpeg)$/);
    const event = { type: "content_block_delta", delta: { type: "text_delta", text } };
    send({ type: "stream_event", event, parent_tool_use_id: "unrelated" });
    send({ type: "stream_event", event });
    if (message.content[0].text?.endsWith("\n\nnotes")) {
      mkdirSync("app");
      writeFileSync("app/package.json", "{}");
      call("note");
    } else if (message.content[0].text === "work") call("run");
    else if (message.content[0].text !== "wait") {
      send({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "text" } } });
      send({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "✓" } } });
      send({ type: "rate_limit_event", rate_limit_info: { status: "allowed_warning", rateLimitType: "five_hour",
        utilization: 0.83, resetsAt: Math.floor(Date.now() / 1000) + 3600 } });
      send({ type: "result", subtype: "success", result: "✓", is_error: false, total_cost_usd: 0.002,
        usage: { input_tokens: 10, cache_creation_input_tokens: 20, cache_read_input_tokens: 70, output_tokens: 5 } });
    }
  }
}
