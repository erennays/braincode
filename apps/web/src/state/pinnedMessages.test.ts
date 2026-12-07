import { describe, expect, it } from "vite-plus/test";
import {
  getPinnedMessageIds,
  isMessagePinned,
  togglePinnedMessage,
  unpinMessage,
} from "./pinnedMessages";

describe("pinnedMessages", () => {
  it("toggles pins per thread key and removes empty entries", () => {
    const initial = {};
    const step1 = togglePinnedMessage(initial, "env:t1", "msg-1");
    expect(getPinnedMessageIds(step1, "env:t1")).toEqual(["msg-1"]);
    expect(isMessagePinned(step1, "env:t1", "msg-1")).toBe(true);
    expect(isMessagePinned(step1, "env:t2", "msg-1")).toBe(false);

    const step2 = togglePinnedMessage(step1, "env:t1", "msg-2");
    expect(getPinnedMessageIds(step2, "env:t1")).toEqual(["msg-1", "msg-2"]);

    const step3 = togglePinnedMessage(step2, "env:t1", "msg-1");
    expect(getPinnedMessageIds(step3, "env:t1")).toEqual(["msg-2"]);

    const step4 = unpinMessage(step3, "env:t1", "msg-2");
    expect(step4).toEqual({});
  });

  it("preserves other threads when unpinning a missing message", () => {
    const map = { "env:t1": ["msg-1"], "env:t2": ["msg-9"] };
    expect(unpinMessage(map, "env:t1", "missing")).toEqual(map);
  });
});
