import { useGT } from "gt-react";
import { PinIcon } from "lucide-react";
import { memo } from "react";

import { cn } from "~/lib/utils";
import { useThreadPinnedMessages } from "../../state/pinnedMessages";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export const MessagePinButton = memo(function MessagePinButton({
  threadKey,
  messageId,
  variant = "ghost",
  className,
}: {
  readonly threadKey: string | null | undefined;
  readonly messageId: string;
  readonly variant?: "outline" | "ghost";
  readonly className?: string;
}) {
  const gt = useGT();
  const { isPinned, togglePin } = useThreadPinnedMessages(threadKey);
  if (!threadKey) return null;

  const pinned = isPinned(messageId);
  const label = pinned ? gt`Unpin message` : gt`Pin message`;

  return (
    <SharedTooltipTrigger
      render={
        <Button
          aria-label={label}
          aria-pressed={pinned}
          onClick={() => togglePin(messageId)}
          type="button"
          size="xs"
          variant={variant === "ghost" ? "ghost-muted" : variant}
          className={className}
        />
      }
      label={
        <>
          <p>{label}</p>
        </>
      }
    >
      <PinIcon className={cn("size-3", pinned && "fill-current text-primary")} />
    </SharedTooltipTrigger>
  );
});
