import {
  CommandId,
  type OrchestrationV2BrainGuardNotice,
  type RunId,
  type ThreadId,
} from "@t3tools/contracts";
import { BrainGuardNotices } from "@t3tools/provider-core/server/BrainGuardNotices";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";

export { BrainGuardNotices };

/** A runaway agent can retry a blocked write many times; the thread shows the first few blocks. */
const MAX_NOTICES_PER_RUN = 20;

const noticeMessage = (notice: OrchestrationV2BrainGuardNotice) =>
  notice.moved.length === 0
    ? `BrainCode stopped a write into the Brain vault: ${notice.reason}.`
    : `Moved ${notice.moved.length} ${notice.moved.length === 1 ? "file" : "files"} out of the Brain vault.`;

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;
  const countByRun = new Map<string, number>();
  const announce = Effect.fn("BrainGuardNotices.announce")(
    function* (threadId: ThreadId, notice: OrchestrationV2BrainGuardNotice, runId?: RunId) {
      const records = yield* projections.getThreadRecords(threadId, ["runs"]);
      const run = records.runs.findLast((candidate) =>
        runId !== undefined
          ? candidate.id === runId
          : (candidate.status === "running" || candidate.status === "waiting") &&
            candidate.providerThreadId !== null,
      );
      if (run === undefined) return;
      const count = (countByRun.get(run.id) ?? 0) + 1;
      // Re-inserting keeps active runs last, so only long-quiet ones are dropped.
      countByRun.delete(run.id);
      for (const oldest of countByRun.keys()) {
        if (countByRun.size < 256) break;
        countByRun.delete(oldest);
      }
      countByRun.set(run.id, count);
      // A move always gets its notice: it carries the paths "Put back" needs.
      if (count > MAX_NOTICES_PER_RUN && notice.moved.length === 0) return;
      const now = yield* DateTime.now;
      const signal = `brain-guard:${count}`;
      const commandId = CommandId.make(`command:${signal}:${run.id}`);
      yield* eventSink.write({
        events: [
          {
            id: yield* ids.allocate.event({ threadId, commandId }),
            type: "turn-item.updated",
            threadId,
            runId: run.id,
            ...(run.rootNodeId === null ? {} : { nodeId: run.rootNodeId }),
            providerInstanceId: run.providerInstanceId,
            occurredAt: now,
            payload: {
              id: ids.derive.runSignalTurnItem({ runId: run.id, signal }),
              threadId,
              runId: run.id,
              nodeId: run.rootNodeId,
              providerThreadId: run.providerThreadId,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              // EventSink allocates the real position.
              ordinal: 0,
              status: "completed",
              title: "Brain guard",
              startedAt: now,
              completedAt: now,
              updatedAt: now,
              type: "system_notice",
              level: "warning",
              message: noticeMessage(notice),
              brainGuard: notice,
            },
          },
        ],
      });
    },
    (effect, threadId: ThreadId) =>
      effect.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("brain-guard.notice-failed", {
            threadId,
            cause: Predicate.hasProperty(cause, "_tag") ? cause._tag : "unknown",
          }),
        ),
      ),
  );
  return BrainGuardNotices.of({ announce });
});

export const layer = Layer.effect(BrainGuardNotices, make);
