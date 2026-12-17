import { assert, it } from "@effect/vitest";
import {
  EventId,
  type OrchestrationV2DomainEvent,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as BrainGuardNotices from "./BrainGuardNotices.ts";

const running = ThreadId.make("thread-running");
const idle = ThreadId.make("thread-idle");
const ended = ThreadId.make("thread-ended");
const written: Array<OrchestrationV2DomainEvent> = [];

const layer = BrainGuardNotices.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.mock(ProjectionStore.ProjectionStoreV2)({
        getThreadRecords: (threadId) =>
          Effect.succeed({
            runs:
              threadId === running || threadId === ended
                ? [
                    {
                      id: RunId.make("run-a"),
                      status: threadId === running ? "running" : "completed",
                      rootNodeId: null,
                      providerThreadId: ProviderThreadId.make("provider-thread-a"),
                      providerInstanceId: ProviderInstanceId.make("claude"),
                    },
                  ]
                : [],
          } as never),
      }),
      Layer.mock(EventSink.EventSinkV2)({
        write: (input) =>
          Effect.sync(() => {
            written.push(...input.events);
            return [];
          }),
      }),
      Layer.mock(IdAllocator.IdAllocatorV2)({
        allocate: { event: () => Effect.succeed(EventId.make(`event-${written.length}`)) } as never,
        derive: {
          runSignalTurnItem: ({ runId, signal }: { runId: RunId; signal: string }) =>
            TurnItemId.make(`${runId}:${signal}`),
        } as never,
      }),
    ),
  ),
);

const notice = {
  reason: "writing a file (/vault/a.py)",
  vaultRoot: "/vault",
  codeFolder: null,
  moved: [],
};

it.layer(layer)("BrainGuardNotices", (it) => {
  it.effect("writes one warning notice per block on the active run", () =>
    Effect.gen(function* () {
      written.length = 0;
      const notices = yield* BrainGuardNotices.BrainGuardNotices;
      yield* notices.announce(running, notice);
      yield* notices.announce(running, {
        ...notice,
        moved: [{ from: "/vault/b.js", to: "/p/b.js" }],
      });
      const items = written.map((event) =>
        event.type === "turn-item.updated" ? event.payload : undefined,
      );
      assert.equal(items.length, 2);
      assert.notEqual(items[0]?.id, items[1]?.id);
      const [first, second] = items;
      assert.equal(first?.type, "system_notice");
      if (first?.type !== "system_notice" || second?.type !== "system_notice") return;
      assert.equal(first.level, "warning");
      assert.deepEqual(first.brainGuard, notice);
      assert.deepEqual(second.brainGuard?.moved, [{ from: "/vault/b.js", to: "/p/b.js" }]);
      assert.equal(second.message, "Moved 1 file out of the Brain vault.");
    }),
  );

  it.effect("stops repeating blocks after a few, but always records a move", () =>
    Effect.gen(function* () {
      written.length = 0;
      const notices = yield* BrainGuardNotices.BrainGuardNotices;
      for (let index = 0; index < 25; index++) yield* notices.announce(running, notice);
      const blocks = written.length;
      yield* notices.announce(running, {
        ...notice,
        moved: [{ from: "/vault/c.py", to: "/p/c.py" }],
      });
      assert.isBelow(blocks, 25);
      assert.equal(written.length, blocks + 1);
    }),
  );

  it.effect("writes nothing when the thread has no active run", () =>
    Effect.gen(function* () {
      written.length = 0;
      const notices = yield* BrainGuardNotices.BrainGuardNotices;
      yield* notices.announce(idle, notice);
      assert.equal(written.length, 0);
    }),
  );

  it.effect("records a move on the run that owned it, even once that run ended", () =>
    Effect.gen(function* () {
      written.length = 0;
      const notices = yield* BrainGuardNotices.BrainGuardNotices;
      const moved = { ...notice, moved: [{ from: "/vault/c.py", to: "/p/c.py" }] };
      yield* notices.announce(ended, moved, RunId.make("run-a"));
      assert.equal(written.length, 1);
      yield* notices.announce(ended, notice);
      assert.equal(written.length, 1);
    }),
  );
});
