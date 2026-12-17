import type { HookCallback } from "@anthropic-ai/claude-agent-sdk";
import {
  type BrainGuardScope,
  brainGuardDenyMessage,
  checkToolCall,
} from "@t3tools/shared/brainGuard";

/** Claude Code's PreToolUse gate: denies writes into the Brain vault, also in bypass mode. */
export function makeClaudeBrainGuardHook(
  guard: BrainGuardScope,
  onBlock: (reason: string) => Promise<void>,
): HookCallback {
  return async (input) => {
    if (input.hook_event_name !== "PreToolUse") return {};
    const reason = checkToolCall(guard.vaultRoot, {
      name: input.tool_name,
      input: input.tool_input,
      cwd: input.cwd,
    });
    if (reason === null) return {};
    await onBlock(reason);
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: brainGuardDenyMessage({ ...guard, reason }),
      },
    };
  };
}
