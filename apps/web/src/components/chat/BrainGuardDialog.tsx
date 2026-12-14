import { T, useGT, Var } from "gt-react";
import { FolderOpenIcon } from "lucide-react";
import { useId, useState } from "react";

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
import { Label } from "../ui/label";

export const BRAIN_GUIDE_URL = "https://github.com/erennays/braincode#brain-your-second-brain";

const AUTO_OPEN_STORAGE_KEY = "braincode:brain-guard-dialog-runs";
/** A notice older than this was read from history, not raised just now. */
const FRESH_NOTICE_MS = 60_000;

/**
 * Whether this notice opens the dialog by itself: the first fresh Brain guard notice of a run
 * claims the run, so closing the dialog keeps it closed until the next run.
 */
export function claimBrainGuardAutoOpen(
  runId: string,
  noticeId: string,
  noticeAt: number,
  now: number,
): boolean {
  let claims: Record<string, string> = {};
  try {
    claims = JSON.parse(sessionStorage.getItem(AUTO_OPEN_STORAGE_KEY) ?? "{}") as Record<
      string,
      string
    >;
  } catch {
    claims = {};
  }
  const claimant = claims[runId];
  if (claimant !== undefined) return claimant === noticeId;
  if (now - noticeAt > FRESH_NOTICE_MS) return false;
  try {
    sessionStorage.setItem(AUTO_OPEN_STORAGE_KEY, JSON.stringify({ ...claims, [runId]: noticeId }));
  } catch {
    // Without storage the dialog opens once per page load.
  }
  return true;
}

/** Closing the dialog ends its run's claim, so a remounted card does not open it again. */
export function dismissBrainGuardAutoOpen(runId: string): void {
  try {
    const claims = JSON.parse(sessionStorage.getItem(AUTO_OPEN_STORAGE_KEY) ?? "{}") as Record<
      string,
      string
    >;
    sessionStorage.setItem(AUTO_OPEN_STORAGE_KEY, JSON.stringify({ ...claims, [runId]: "" }));
  } catch {
    // Without storage the dialog opens once per page load.
  }
}

const trimSeparators = (value: string) => value.trim().replace(/[\\/]+$/, "");

/** `~/Projects` → location `~`, name `Projects`. */
function splitBaseDirectory(baseDirectory: string | null): { location: string; name: string } {
  const trimmed = trimSeparators(baseDirectory ?? "");
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  if (trimmed === "" || cut <= 0) return { location: "~", name: "" };
  return { location: trimmed.slice(0, cut), name: trimmed.slice(cut + 1) };
}

/**
 * Asks where a Brain thread's code goes. The chat stays in Brain; the folder becomes one of its
 * project's folders, so agents may write there.
 */
export function BrainGuardDialog({
  open,
  onClose,
  projectTitle,
  baseDirectory,
  pickFolder,
  choose,
}: {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly projectTitle: string;
  /** Settings' folder for new projects, when there is one. */
  readonly baseDirectory: string | null;
  /** Offered only where the picker returns a path on the environment's machine. */
  readonly pickFolder: (() => Promise<string | null>) | undefined;
  /** Resolves to an error to show, or null once the folder is set. */
  readonly choose: (path: string) => Promise<string | null>;
}) {
  const gt = useGT();
  const id = useId();
  const defaults = splitBaseDirectory(baseDirectory);
  const [location, setLocation] = useState(defaults.location);
  const [name, setName] = useState(defaults.name);
  const [subfolder, setSubfolder] = useState(projectTitle);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const namePlaceholder = gt({ context: "folder name for code projects" })`Projects`;
  const path = [trimSeparators(location) || "~", name.trim() || namePlaceholder, subfolder.trim()]
    .filter((part) => part !== "")
    .join("/");

  const submit = async () => {
    setPending(true);
    setError(null);
    const refusal = await choose(path).catch((cause: unknown) => String(cause));
    setPending(false);
    if (refusal === null) onClose();
    else setError(refusal);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      <DialogPopup className="sm:max-w-lg" showCloseButton={!pending}>
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>This chat runs in your Brain</T>
            </DialogTitle>
            <DialogDescription>
              <T>
                Brain is for notes. Code and files go in a separate project folder, and your chat
                stays in Brain.
              </T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-location`}>
                <T>Location</T>
              </Label>
              <div className="flex gap-2">
                <Input
                  id={`${id}-location`}
                  value={location}
                  onChange={(event) => {
                    setLocation(event.target.value);
                    setError(null);
                  }}
                  disabled={pending}
                  spellCheck={false}
                  autoComplete="off"
                />
                {pickFolder === undefined ? null : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={pending}
                    onClick={() => {
                      void pickFolder().then((picked) => {
                        if (picked !== null) setLocation(picked);
                      });
                    }}
                  >
                    <FolderOpenIcon aria-hidden />
                    <T>Choose…</T>
                  </Button>
                )}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-name`}>
                <T>Folder name</T>
              </Label>
              <Input
                id={`${id}-name`}
                value={name}
                placeholder={namePlaceholder}
                onChange={(event) => {
                  setName(event.target.value);
                  setError(null);
                }}
                disabled={pending}
                spellCheck={false}
                autoComplete="off"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-subfolder`}>
                <T>Subfolder</T>
              </Label>
              <Input
                id={`${id}-subfolder`}
                value={subfolder}
                onChange={(event) => {
                  setSubfolder(event.target.value);
                  setError(null);
                }}
                disabled={pending}
                spellCheck={false}
                autoComplete="off"
              />
            </div>
            <p className="text-sm text-muted-foreground">
              <T>
                Code will go to <Var>{path}</Var>
              </T>
            </p>
            <a
              href={BRAIN_GUIDE_URL}
              target="_blank"
              rel="noreferrer"
              className="text-sm text-primary underline-offset-4 hover:underline"
            >
              <T>Read the Brain guide</T>
            </a>
            {error === null ? null : (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              <T>Not now</T>
            </Button>
            <Button type="submit" disabled={pending}>
              <T>Use this folder</T>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
