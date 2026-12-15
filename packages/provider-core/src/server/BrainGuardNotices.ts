import type { OrchestrationV2BrainGuardNotice, RunId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Adapters in any package announce Brain guard blocks here; the server owns the thread write. */
export class BrainGuardNotices extends Context.Service<
  BrainGuardNotices,
  {
    /**
     * Shows the thread that BrainCode stopped or moved a write into the Brain vault. Goes on
     * `runId`, even if it has ended, or else on the thread's active run.
     */
    readonly announce: (
      threadId: ThreadId,
      notice: OrchestrationV2BrainGuardNotice,
      runId?: RunId,
    ) => Effect.Effect<void>;
  }
>()("@t3tools/provider-core/server/BrainGuardNotices") {}
