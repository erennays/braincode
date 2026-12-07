import { T, useGT, Var } from "gt-react";
import { PlusIcon, TagIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import {
  addThreadTag,
  collectAllThreadTags,
  getThreadTags,
  normalizeThreadTag,
  removeThreadTag,
} from "../../state/sidebarOrganization";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";

export function ThreadTagsDialog({
  threadKey,
  threadTitle,
  open,
  onOpenChange,
}: {
  readonly threadKey: string | null;
  readonly threadTitle: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const gt = useGT();
  const inputRef = useRef<HTMLInputElement>(null);
  const [draftTag, setDraftTag] = useState("");
  const threadTagsByKey = useClientSettings((settings) => settings.threadTagsByKey);

  if (!open || threadKey === null) return null;

  const assignedTags = getThreadTags(threadTagsByKey, threadKey);
  const allKnownTags = collectAllThreadTags(threadTagsByKey);
  const normalizedDraft = normalizeThreadTag(draftTag);
  const canAddDraft = normalizedDraft.length > 0 && !assignedTags.includes(normalizedDraft);

  const handleAdd = () => {
    if (!canAddDraft) return;
    updateClientSettings({
      threadTagsByKey: addThreadTag(threadTagsByKey, threadKey, normalizedDraft),
    });
    setDraftTag("");
  };

  const handleToggleTag = (tag: string) => {
    const isAssigned = assignedTags.includes(tag);
    updateClientSettings({
      threadTagsByKey: isAssigned
        ? removeThreadTag(threadTagsByKey, threadKey, tag)
        : addThreadTag(threadTagsByKey, threadKey, tag),
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup
        className="sm:max-w-md"
        initialFocus={(openType) => (openType === "touch" ? true : (inputRef.current ?? true))}
      >
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              <TagIcon className="size-4 text-muted-foreground" aria-hidden />
              <T>Thread tags</T>
            </span>
          </DialogTitle>
          <DialogDescription>
            <T>
              Add or remove tags for <Var>{threadTitle}</Var>.
            </T>
          </DialogDescription>
        </DialogHeader>

        <DialogPanel>
          <div className="flex flex-col gap-4">
            <form
              className="flex items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                handleAdd();
              }}
            >
              <Input
                ref={inputRef}
                value={draftTag}
                onChange={(event) => setDraftTag(event.target.value)}
                placeholder={gt`e.g. urgent, bug, review`}
                autoComplete="off"
                aria-label={gt`New tag`}
              />
              <Button type="submit" size="sm" disabled={!canAddDraft}>
                <PlusIcon className="size-3.5" aria-hidden />
                <T>Add</T>
              </Button>
            </form>

            {assignedTags.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  <T>Assigned tags</T>
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {assignedTags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded-full border border-primary/40 bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-foreground"
                    >
                      <span>#{tag}</span>
                      <button
                        type="button"
                        aria-label={gt`Remove tag ${{ tag }}`}
                        onClick={() => handleToggleTag(tag)}
                        className="inline-flex cursor-pointer items-center rounded-full text-muted-foreground hover:text-foreground"
                      >
                        <XIcon className="size-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                <T>No tags assigned to this thread yet.</T>
              </p>
            )}

            {allKnownTags.length > 0 ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-xs font-medium text-muted-foreground">
                  <T>All existing tags</T>
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {allKnownTags.map((tag) => {
                    const selected = assignedTags.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => handleToggleTag(tag)}
                        className={cn(
                          "cursor-pointer rounded-full border px-2.5 py-0.5 text-xs transition-colors",
                          selected
                            ? "border-primary bg-primary/15 font-medium text-foreground"
                            : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        #{tag}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </DialogPanel>

        <DialogFooter>
          <Button type="button" onClick={() => onOpenChange(false)}>
            <T>Done</T>
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
