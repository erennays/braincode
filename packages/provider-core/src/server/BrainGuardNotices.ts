import type { OrchestrationV2BrainGuardNotice, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Adapters in any package announce Brain guard blocks here; the server owns the thread write. */
export class BrainGuardNotices extends Context.Service<
  BrainGuardNotices,
  {
    /** Shows the thread that BrainCode stopped or moved a write into the Brain vault. */
    readonly announce: (
      threadId: ThreadId,
      notice: OrchestrationV2BrainGuardNotice,
    ) => Effect.Effect<void>;
  }
>()("@t3tools/provider-core/server/BrainGuardNotices") {}
