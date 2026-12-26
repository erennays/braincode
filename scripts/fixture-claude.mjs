// Offline stream-json peer for the local subscription adapter.
import assert from "node:assert/strict";
import { createInterface } from "node:readline";

for (const flag of ["--restricted", "--safe-mode", "--strict-mcp-config", "--no-session-persistence"]) {
  assert.ok(process.argv.includes(flag));
}
assert.equal(process.argv[process.argv.indexOf("--tools") + 1], "Read,Glob,Grep");
const send = packet => console.log(JSON.stringify(packet));
let model = "default";
let effort;
for await (const line of createInterface({ input: process.stdin })) {
  const { type, request, request_id, message } = JSON.parse(line);
  if (type === "control_request") {
    let response = {};
    if (request.subtype === "initialize") {
      response = { current_permission_mode: "dontAsk",
        account: { apiProvider: "firstParty", subscriptionType: "test", email: "private@example.invalid" },
        models: [{ value: "default" }, { value: "large", supportedEffortLevels: ["low", "high"] }] };
    } else if (request.subtype === "set_model") model = request.model;
    else if (request.subtype === "apply_flag_settings") effort = request.settings.effortLevel;
    else if (request.subtype === "interrupt") send({ type: "result", is_error: true });
    else assert.fail("Unknown control");
    send({ type: "control_response", response: { subtype: "success", request_id, response } });
  } else {
    assert.equal(type, "user");
    assert.equal(message.role, "user");
    const text = model + "/" + effort;
    const event = { type: "content_block_delta", delta: { type: "text_delta", text } };
    send({ type: "stream_event", event, parent_tool_use_id: "unrelated" });
    send({ type: "stream_event", event });
    if (message.content[0].text !== "wait") {
      send({ type: "stream_event", event: { type: "content_block_start", content_block: { type: "text" } } });
      send({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "✓" } } });
      send({ type: "result", subtype: "success", result: "✓", is_error: false });
    }
  }
}
