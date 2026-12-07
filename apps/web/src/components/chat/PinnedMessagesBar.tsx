import { T, useGT, Var } from "gt-react";
import { ChevronDownIcon, ChevronUpIcon, PinIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export interface PinnedTimelineEntry {
  readonly messageId: string;
  readonly rowIndex: number;
  readonly role: "user" | "assistant";
  readonly preview: string;
}

export function PinnedMessagesBar({
  entries,
  onJumpTo,
  onUnpin,
}: {
  readonly entries: ReadonlyArray<PinnedTimelineEntry>;
  readonly onJumpTo: (entry: PinnedTimelineEntry) => void;
  readonly onUnpin: (messageId: string) => void;
}) {
  const gt = useGT();
  const [rawIndex, setRawIndex] = useState(0);

  if (entries.length === 0) return null;

  const activeIndex = Math.min(rawIndex, entries.length - 1);
  const activeEntry = entries[activeIndex]!;

  const jumpOffset = (delta: number) => {
    const nextIndex = (activeIndex + delta + entries.length) % entries.length;
    setRawIndex(nextIndex);
    onJumpTo(entries[nextIndex]!);
  };

  return (
    <div
      data-testid="pinned-messages-bar"
      className="pointer-events-none absolute inset-x-0 top-2 z-20 mx-auto flex w-full max-w-[var(--chat-lane-max-width,48rem)] justify-center px-3"
    >
      <div className="pointer-events-auto flex max-w-full items-center gap-1 rounded-full border border-border/80 bg-background/90 px-2.5 py-1 text-xs shadow-sm backdrop-blur-md">
        <PinIcon className="size-3.5 shrink-0 text-primary" aria-hidden />
        <span className="shrink-0 font-medium tabular-nums text-muted-foreground">
          {activeIndex + 1}/{entries.length}
        </span>
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              onClick={() => onJumpTo(activeEntry)}
              className="min-w-0 max-w-64 truncate px-1 text-left text-foreground hover:text-primary focus-visible:outline-2 focus-visible:outline-ring"
            />
          }
          label={activeEntry.preview}
        >
          {activeEntry.preview}
        </SharedTooltipTrigger>

        {entries.length > 1 ? (
          <div className="flex shrink-0 items-center">
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Previous pinned message`}
                  onClick={() => jumpOffset(-1)}
                />
              }
              label={<T>Previous pinned message</T>}
            >
              <ChevronUpIcon className="size-3.5" />
            </SharedTooltipTrigger>
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Next pinned message`}
                  onClick={() => jumpOffset(1)}
                />
              }
              label={<T>Next pinned message</T>}
            >
              <ChevronDownIcon className="size-3.5" />
            </SharedTooltipTrigger>
          </div>
        ) : null}

        <Menu>
          <MenuTrigger
            render={
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                aria-label={gt`View all pinned messages`}
              />
            }
          >
            <T>
              Pins (<Var>{entries.length}</Var>)
            </T>
          </MenuTrigger>
          <MenuPopup align="end" className="max-w-80">
            {entries.map((entry, index) => (
              <div key={entry.messageId} className="flex items-center gap-1 pe-1">
                <MenuItem
                  className="min-w-0 flex-1"
                  onClick={() => {
                    setRawIndex(index);
                    onJumpTo(entry);
                  }}
                >
                  <span className="shrink-0 font-medium text-muted-foreground">
                    {entry.role === "user" ? gt`You` : gt`Assistant`}:
                  </span>
                  <span className="min-w-0 truncate">{entry.preview}</span>
                </MenuItem>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Unpin message`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onUnpin(entry.messageId);
                  }}
                >
                  <XIcon className="size-3" />
                </Button>
              </div>
            ))}
          </MenuPopup>
        </Menu>
      </div>
    </div>
  );
}
