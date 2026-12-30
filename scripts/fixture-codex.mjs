// Offline app-server protocol peer. Only test inputs go through these pipes.
import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { resolve } from "node:path";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";

assert.equal(process.argv.at(-1), "app-server");
const send = packet => console.log(JSON.stringify(packet));
const threadId = "test-thread";
const expected = process.env.SKILL_EXPECTATION ? readFileSync(process.env.SKILL_EXPECTATION, "utf8") : "none";
const paths = ["repo", "user", "system", "other"].map(scope => resolve("catalog", scope, scope === "other" ? "keep" : "inspect", "SKILL.md"));
let mcp;
let listed = false;
let turn = 0;
let initialized = false;
let pending;
const mode = process.argv[2];
for await (const line of createInterface({ input: process.stdin })) {
  const { method, params, id, result } = JSON.parse(line);
  const reply = result => send({ id, result });
  if (method === "initialize") {
    if (mode === "hold") continue;
    assert.equal(params.clientInfo.name, "braincode");
    reply({ userAgent: "test" });
  } else if (method === "initialized") {
    initialized = true;
  } else if (method === "account/read") {
    assert.ok(initialized);
    assert.equal(params.refreshToken, false);
    if (mode === "auth-rpc-error") {
      send({ id, error: { code: -32001, message: "secret token sk-12345 expired", data: { codexErrorInfo: "unauthorized" } } });
      continue;
    }
    if (mode === "network-error") {
      send({ id, error: { code: -32002, message: "dns failure", data: { codexErrorInfo: "httpConnectionFailed" } } });
      continue;
    }
    reply({ account: mode === "signed-out" ? null : {
      type: mode === "key" ? "apiKey" : "chatgpt", email: "private@example.invalid",
    } });
  } else if (method === "model/list") {
    if (mode === "empty-models") {
      reply({ data: [], nextCursor: null });
      continue;
    }
    if (mode === "no-default-model") {
      reply({ data: [
        { model: "economy", displayName: "Economy", isDefault: false, inputModalities: ["text"] },
        { model: "flagship", displayName: "Flagship", isDefault: false, inputModalities: ["text", "image"] },
      ], nextCursor: null });
      continue;
    }
    const model = params.cursor ? "large" : "small";
    reply({ data: [
      { model: "hidden", hidden: true },
      { model, displayName: model, isDefault: model === "small", defaultReasoningEffort: "low",
        supportedReasoningEfforts: (model === "large" ? ["low", "high"] : ["low"]).map(reasoningEffort => ({ reasoningEffort })) },
    ], nextCursor: params.cursor ? null : "second" });
  } else if (method === "skills/list") {
    assert.notEqual(expected, "none");
    assert.equal(listed, false);
    listed = true;
    assert.deepEqual(params.cwds, [process.cwd()]);
    if (expected === "fail") {
      send({ id, error: { code: -32000, message: "private details" } });
      continue;
    }
    reply({ data: [{ cwd: process.cwd(), skills: paths.map((path, i) => ({
      name: i === 3 ? "inspect" : "alias", path, scope: ["repo", "user", "system", "repo"][i], enabled: true,
    })) }] });
  } else if (method === "config/read") {
    assert.deepEqual(params, { cwd: process.cwd(), includeLayers: false });
    reply({ config: { mcp_servers: { docs: { url: "https://example.invalid/own" } } } });
  } else if (method === "thread/start") {
    assert.notEqual(expected, "fail");
    assert.equal(listed, expected === "off");
    const { braincode_docs, ...own } = params.config.mcp_servers;
    assert.deepEqual(own, { docs: { enabled: false } });
    mcp = braincode_docs;
    assert.equal(!!mcp, mode === "mcp" && params.sandbox !== "read-only");
    if (mode !== "mcp") assert.deepEqual(params.config.skills, listed ? { config: paths.slice(0, 2).map(path => ({ path, enabled: false })) } : undefined);
    assert.ok(["read-only never", "read-only on-request", "workspace-write on-request"]
      .includes(params.sandbox + " " + params.approvalPolicy));
    assert.equal(params.ephemeral, true);
    assert.match(params.developerInstructions, /request approval/);
    reply({ thread: { id: threadId }, model: mode === "no-default-model" ? null : "small", modelProvider: "openai",
      sandbox: { type: mode === "unsafe" ? "dangerFullAccess" : params.sandbox === "read-only" ? "readOnly" : "workspaceWrite" },
      approvalPolicy: params.approvalPolicy });
  } else if (method === "account/rateLimits/read") {
    const window = (usedPercent, windowDurationMins) => ({ usedPercent, windowDurationMins, resetsAt: Math.floor(Date.now() / 1000) + 3600 });
    reply({ rateLimits: { limitId: "codex", primary: window(mode === "full" ? 100 : 12, 300), secondary: window(40, 10080) }, rateLimitsByLimitId: null });
  } else if (method === "turn/start") {
    assert.equal(params.threadId, threadId);
    if (process.env.COMPARE_LOG) appendFileSync(process.env.COMPARE_LOG, JSON.stringify([process.cwd(), params.input[0].text]) + "\n");
    if (mode === "objective") appendFileSync(process.env.OBJECTIVE_LOG, JSON.stringify(params.input[0].text) + "\n");
    const asks = params.approvalPolicy === "on-request";
    assert.equal(params.sandboxPolicy.networkAccess, false);
    if (params.sandboxPolicy.type === "readOnly") assert.ok(asks || params.approvalPolicy === "never");
    else assert.deepEqual([asks, params.sandboxPolicy.writableRoots], [true, [process.cwd()]]);
    if (mode === "planning") {
      assert.equal(params.approvalPolicy, "never");
      assert.equal(params.sandboxPolicy.type, "readOnly");
      assert.match(params.input[0].text, /^Planning only[\s\S]*Design a fix$/);
    }
    if (mode === "handoff") {
      const text = params.input[0].text;
      if (turn === 0) assert.ok(text.endsWith("Reviewed decision\n\nCurrent request\nContinue"));
      else assert.equal(text, "Next");
    }
    const short = params.input[0].text;
    if (/^(Name the conversation|Write a Git commit)/.test(short)) {
      assert.equal(params.sandboxPolicy.type, "readOnly");
      assert.ok(process.cwd().endsWith("brief"));
      const text = short.startsWith("Name") ? '"Short name"' : "Describe " + (/diff --git a\/(\S+)/.exec(short)?.[1] ?? "nothing") + (/hidden-value|Private note/.test(short) ? " LEAK" : "");
      if (short.startsWith("Name")) assert.match(short, /<conversation>\nHello[\s\S]*Turn 1/);
      const briefId = String(++turn);
      reply({ turn: { id: briefId, status: "inProgress" } });
      send({ method: "item/completed", params: { threadId, turnId: briefId, item: { id: "a", type: "agentMessage", text } } });
      send({ method: "turn/completed", params: { threadId, turn: { id: briefId, status: "completed" } } });
      continue;
    }
    const image = params.input[1];
    if (image) assert.ok(image.type === "image" && /^data:image\/(png;base64,iVBOR|jpeg;base64,\/9j)/.test(image.url));
    const turnId = String(++turn);
    reply({ turn: { id: turnId, status: "inProgress" } });
    if (mode === "mcp") {
      await (await import("./fixture-mcp.mjs")).invoke(mcp);
      send({ method: "item/completed", params: { threadId, turnId, item: { id: "a", type: "agentMessage", text: "approved" } } });
      send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed" } } });
      continue;
    }
    const stream = { threadId, turnId, itemId: "a" };
    const delta = (delta, extra) => send({ method: "item/agentMessage/delta", params: { ...stream, delta, ...extra } });
    if (mode === "questions" || (mode === "phone" && params.input[0].text === "questions")) {
      pending = stream;
      send({ method: "item/tool/requestUserInput", id: "form", params: { ...stream, questions: [
        { id: "platform", header: "Target", question: "Which platform?", options: [{ label: "Linux", description: "Desktop" }, { label: "Windows" }] },
        { id: "notes", header: "Scope", question: "What should I check?", options: null },
      ] } });
      continue;
    }
    if (mode === "quota" || mode === "last-turn") {
      send({ method: "account/rateLimits/updated", params: { rateLimits: { limitId: "codex",
        primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 1800 } } } });
    }
    if (mode === "renew") {
      if (turn === 1) {
        send({ method: "account/rateLimits/updated", params: { rateLimits: { limitId: "codex",
          primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 3 } } } });
        send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error: { codexErrorInfo: "usageLimitExceeded" } } } });
        continue;
      }
      assert.match(params.input[0].text, /^A usage limit interrupted your previous turn[\s\S]*Original$/);
    }
    if (mode === "overflow" && !params.input[0].text.includes("Reviewed task")) {
      send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error: { codexErrorInfo: "contextWindowExceeded" } } } });
      continue;
    }
    if (mode === "overflow") {
      assert.ok(params.input[0].text.endsWith("Current request\nKeep this request intact"));
      assert.ok(params.input[0].text.startsWith("Planning only"));
    }
    if (mode === "quota") {
      send({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "failed", error: { codexErrorInfo: "usageLimitExceeded" } } } });
      continue;
    }
    const total = mode === "partial" ? { totalTokens: 375 * turn }
      : { inputTokens: 1000 * turn, cachedInputTokens: 600 * turn, outputTokens: 50 * turn, reasoningOutputTokens: 15 * turn };
    send({ method: "thread/tokenUsage/updated", params: { threadId, turnId, tokenUsage: { total, last: { totalTokens: 640 }, modelContextWindow: turn === 1 ? 8192 : null } } });
    delta("wrong thread", { threadId: "other" });
    delta("wrong turn", { turnId: "other" });
    const prefix = "Turn " + turn + " (" + params.model + "/" + params.effort + ") ";
    delta(prefix);
    if (asks) {
      pending = { ...stream, prefix, work: [] };
      if (params.input[0].text.endsWith("\n\nnotes")) {
        writeFileSync("stray.bin", "x");
        const item = { id: "note", type: "fileChange", changes: [{ path: process.cwd() + "/Projects/note.md", kind: { type: "add" }, diff: "x" }] };
        send({ method: "item/started", params: { ...stream, item } });
        send({ id: "note", method: "item/fileChange/requestApproval", params: { ...stream, itemId: "note" } });
        continue;
      }
      const item = { id: "run", type: "commandExecution", command: "make test", commandActions: [{ type: "unknown" }], status: "inProgress" };
      send({ method: "item/started", params: { ...stream, item } });
      const long = mode === "phone" && params.input[0].text === "long";
      send({ id: "run", method: "item/commandExecution/requestApproval", params: { ...stream, itemId: "run",
        command: long ? "make test " + "argument ".repeat(2000) + "END" : "make test",
        reason: long ? "Check all targets" : undefined, cwd: process.cwd() } });
      continue;
    }
    pending = { ...stream, prefix: prefix + (image ? "image " + params.input[0].text + " " : ""), text: params.input[0].text };
    send({ id: "approval", method: "item/commandExecution/requestApproval", params: stream });
  } else if (id === "note") {
    pending.work.push(result.decision);
    send({ method: "item/completed", params: { ...pending, item: { id, type: "fileChange", changes: [], status: "completed" } } });
    const item = { id: "run", type: "commandExecution", command: "make test", commandActions: [] };
    send({ method: "item/started", params: { ...pending, item } });
    send({ id: "run", method: "item/commandExecution/requestApproval", params: { ...pending, itemId: "run", command: "make test", cwd: process.cwd() } });
  } else if (id === "run" || id === "patch") {
    pending.work.push(result.decision);
    const status = result.decision === "accept" ? "completed" : "declined";
    const end = item => send({ method: "item/completed", params: { ...pending, item: { ...item, status } } });
    if (id === "run") {
      end({ id, type: "commandExecution", command: "make test", commandActions: [], aggregatedOutput: "2 passed", exitCode: 0 });
      const item = { id: "patch", type: "fileChange", changes: [{ path: process.cwd() + "/a.txt", kind: { type: "update" }, diff: "-old\n+new" }] };
      send({ method: "item/started", params: { ...pending, item } });
      send({ id: "patch", method: "item/fileChange/requestApproval", params: { ...pending, itemId: "patch" } });
    } else {
      end({ id, type: "fileChange", changes: [] });
      send({ method: "item/completed", params: { ...pending, item: { id: "b", type: "agentMessage", text: pending.work.join() } } });
      send({ method: "turn/completed", params: { threadId, turn: { id: pending.turnId, status: "completed" } } });
    }
  } else if (id === "form") {
    assert.equal(result.answers.platform.answers.length, 1);
    assert.equal(result.answers.notes.answers.length, 1);
    send({ method: "item/completed", params: { ...pending,
      item: { id: "a", type: "agentMessage", text: "Continuing on " + result.answers.platform.answers[0] + " with " + result.answers.notes.answers[0] } } });
    send({ method: "turn/completed", params: { threadId, turn: { id: pending.turnId, status: "completed" } } });
  } else if (id === "approval") {
    assert.equal(result.decision, "decline");
    if (pending.text === "wait") continue;
    send({ method: "item/completed", params: { threadId, turnId: pending.turnId,
      item: { id: "a", type: "agentMessage", text: pending.prefix + (mode === "compare" ? "Long reply ".repeat(60) : "") + "✓" } } });
    send({ method: "turn/completed", params: { threadId, turn: { id: pending.turnId, status: "completed" } } });
  } else if (method === "turn/steer") {
    const [{ text }] = params.input;
    assert.deepEqual(params, { threadId, expectedTurnId: pending.turnId, input: [{ type: "text", text }] });
    const end = () => send({ method: "turn/completed", params: { threadId, turn: { id: pending.turnId, status: "completed" } } });
    if (text === "Late" || text === "Unanswered") end();
    if (text === "Unanswered") continue;
    if (text === "Refuse" || text === "Late") {
      send({ id, error: { code: -32600, message: "no active turn to steer" } });
      continue;
    }
    reply({ turnId: pending.turnId });
    send({ method: "item/completed", params: { ...pending, item: { id: "steer" + id, type: "agentMessage", text: "Heard " + text } } });
    if (text === "Finish") end();
  } else if (method === "turn/interrupt") {
    assert.deepEqual(params, { threadId, turnId: pending.turnId });
    reply({});
    send({ method: "turn/completed", params: { threadId, turn: { id: pending.turnId, status: "interrupted" } } });
  } else {
    assert.fail("Unexpected request");
  }
}
