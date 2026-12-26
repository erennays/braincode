// Offline app-server protocol peer. Only test inputs go through these pipes.
import assert from "node:assert/strict";
import { createInterface } from "node:readline";

assert.equal(process.argv.at(-1), "app-server");
const send = packet => console.log(JSON.stringify(packet));
const threadId = "test-thread";
let turn = 0;
let initialized = false;
let pending;
const mode = process.argv[2];
for await (const line of createInterface({ input: process.stdin })) {
  const { method, params, id, result } = JSON.parse(line);
  const reply = result => send({ id, result });
  if (method === "initialize") {
    assert.equal(params.clientInfo.name, "braincode");
    reply({ userAgent: "test" });
  } else if (method === "initialized") {
    initialized = true;
  } else if (method === "account/read") {
    assert.ok(initialized);
    assert.equal(params.refreshToken, false);
    reply({ account: mode === "signed-out" ? null : {
      type: mode === "key" ? "apiKey" : "chatgpt", email: "private@example.invalid",
    } });
  } else if (method === "model/list") {
    const model = params.cursor ? "large" : "small";
    reply({ data: [
      { model: "hidden", hidden: true },
      { model, displayName: model, isDefault: model === "small", defaultReasoningEffort: "low",
        supportedReasoningEfforts: (model === "large" ? ["low", "high"] : ["low"]).map(reasoningEffort => ({ reasoningEffort })) },
    ], nextCursor: params.cursor ? null : "second" });
  } else if (method === "thread/start") {
    assert.equal(params.sandbox, "read-only");
    assert.equal(params.approvalPolicy, "never");
    assert.equal(params.ephemeral, true);
    reply({ thread: { id: threadId }, model: "small", modelProvider: "openai",
      sandbox: { type: mode === "unsafe" ? "workspaceWrite" : "readOnly" }, approvalPolicy: "never" });
  } else if (method === "turn/start") {
    assert.equal(params.threadId, threadId);
    assert.deepEqual(params.sandboxPolicy, { type: "readOnly", networkAccess: false });
    assert.equal(params.approvalPolicy, "never");
    assert.equal(params.input.length, 1);
    const turnId = String(++turn);
    reply({ turn: { id: turnId, status: "inProgress" } });
    const stream = { threadId, turnId, itemId: "a" };
    const delta = (delta, extra) => send({ method: "item/agentMessage/delta", params: { ...stream, delta, ...extra } });
    delta("wrong thread", { threadId: "other" });
    delta("wrong turn", { turnId: "other" });
    const prefix = "Turn " + turn + " (" + params.model + "/" + params.effort + ") ";
    delta(prefix);
    pending = { ...stream, prefix, text: params.input[0].text };
    send({ id: "approval", method: "item/commandExecution/requestApproval", params: stream });
  } else if (id === "approval") {
    assert.equal(result.decision, "decline");
    if (pending.text === "wait") continue;
    send({ method: "item/completed", params: { threadId, turnId: pending.turnId,
      item: { id: "a", type: "agentMessage", text: pending.prefix + "✓" } } });
    send({ method: "turn/completed", params: { threadId, turn: { id: pending.turnId, status: "completed" } } });
  } else if (method === "turn/interrupt") {
    assert.deepEqual(params, { threadId, turnId: pending.turnId });
    reply({});
    send({ method: "turn/completed", params: { threadId, turn: { id: pending.turnId, status: "interrupted" } } });
  } else {
    assert.fail("Unexpected request");
  }
}
