import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  scopedThreadKey,
  scopeProjectRef,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import { normalizeProjectPathForComparison } from "@t3tools/client-runtime/state/projects";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { ProjectId, ScopedThreadRef, ThreadWorkspaceFolderMode } from "@t3tools/contracts";
import { foldSearchText } from "@t3tools/shared/path";
import { part, plural, T, useGT, Var } from "gt-react";
import { FolderCogIcon, FolderXIcon, LayersIcon, SearchIcon } from "lucide-react";
import { useRef, useState } from "react";

import { m } from "../../i18n/messages";
import { openEditProjectWorkspaceDialog } from "../../state/chatGroupDialog";
import { useProjects, useThreadShells } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import {
  readRecentMoveTargets,
  rememberMoveTarget,
  sortMoveTargetProjects,
} from "./threadMoveRecentTargets";
import {
  closeThreadWorkspaceDialog,
  openThreadWorkspaceDialog,
  threadWorkspaceDialogAtom,
  type ThreadWorkspaceDialogRequest,
} from "../../state/threadWorkspace";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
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
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Radio, RadioGroup } from "../ui/radio-group";
import { toastManager } from "../ui/toast";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";

export function MissingWorkspaceWarning({
  thread,
  path,
  changeProject,
  canMove,
  checking,
  onCheck,
}: {
  readonly thread: ScopedThreadRef;
  readonly path: string;
  readonly changeProject: boolean;
  readonly canMove: boolean;
  readonly checking: boolean;
  readonly onCheck: () => void;
}) {
  const gt = useGT();
  return (
    <div className="chat-content-lane py-3">
      <Alert variant="warning" size="compact" controlAlignment="first-line">
        <FolderXIcon />
        <AlertTitle>
          <T>Workspace folder missing</T>
        </AlertTitle>
        <AlertDescription>
          <code className="break-all">{path}</code>
          <div className="flex flex-wrap gap-1.5">
            {canMove ? (
              <>
                <Button
                  size="xs"
                  onClick={() =>
                    openThreadWorkspaceDialog(
                      thread,
                      changeProject ? "project-directory" : "directory",
                    )
                  }
                >
                  {changeProject ? <T>Change project folder</T> : <T>Choose folder</T>}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => openThreadWorkspaceDialog(thread, "scratch")}
                >
                  <T>Continue without project</T>
                </Button>
              </>
            ) : null}
            <Button size="xs" variant="ghost" disabled={checking} onClick={onCheck}>
              {checking ? gt`Checking…` : gt`Check again`}
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    </div>
  );
}

export function resolveThreadMoveFolderRelationship(
  source: string | undefined,
  destinationRoot: string,
): "same" | "different" | "unknown" {
  if (!source) return "unknown";
  const normalizedSource = normalizeProjectPathForComparison(source);
  const normalizedDestination = normalizeProjectPathForComparison(destinationRoot);
  if (normalizedSource.length === 0 || normalizedDestination.length === 0) return "unknown";
  return normalizedSource === normalizedDestination ? "same" : "different";
}

export function buildThreadWorkspaceMoveTarget(input: {
  readonly mode: "project" | "scratch";
  readonly showScratch: boolean;
  readonly selection: ProjectId | "scratch" | null;
  readonly selectedProject:
    | Pick<{ readonly id: ProjectId; readonly workspaceRoot: string }, "id" | "workspaceRoot">
    | undefined;
  readonly source: string | undefined;
  readonly folderMode: ThreadWorkspaceFolderMode;
}) {
  if (input.mode === "scratch" || (input.showScratch && input.selection === "scratch")) {
    return { type: "scratch" } as const;
  }
  if (!input.selectedProject) return null;
  const folderRelationship = resolveThreadMoveFolderRelationship(
    input.source,
    input.selectedProject.workspaceRoot,
  );
  return {
    type: "project",
    projectId: input.selectedProject.id,
    ...(folderRelationship === "different" ? { folderMode: input.folderMode } : {}),
  } as const;
}

export function ThreadWorkspaceDialogHost() {
  const request = useAtomValue(threadWorkspaceDialogAtom);
  return request === null ? null : (
    <ThreadWorkspaceDialog
      key={request.threads.map((thread) => thread.threadId).join() + request.mode}
      request={request}
    />
  );
}

function ThreadWorkspaceDialog({ request }: { readonly request: ThreadWorkspaceDialogRequest }) {
  const { threads, mode } = request;
  const thread = threads[0];
  const isBulk = threads.length > 1;
  const gt = useGT();
  const requestKeys = new Set(threads.map(scopedThreadKey));
  const shells = useThreadShells().filter((shell) =>
    requestKeys.has(scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id))),
  );
  const allProjects = useProjects();
  const projectOf = (projectId: ProjectId) =>
    allProjects.find(
      (project) => project.environmentId === thread.environmentId && project.id === projectId,
    );
  const sources = threads.map((ref) => {
    const refShell = shells.find((candidate) => candidate.id === ref.threadId);
    return {
      ref,
      source: refShell
        ? (refShell.worktreePath ?? projectOf(refShell.projectId)?.workspaceRoot)
        : undefined,
    };
  });
  const shell = shells.length === 1 ? shells[0] : undefined;
  const current = shell ? projectOf(shell.projectId) : undefined;
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState("");
  const query = foldSearchText(search.trim());
  const [recentTargetIds] = useState(() => readRecentMoveTargets(thread.environmentId));
  // A project is no destination only when every thread already lives in its folder.
  const filteredProjects = allProjects.filter(
    (project) =>
      project.environmentId === thread.environmentId &&
      !project.archivedAt &&
      !project.isScratch &&
      !(
        shells.length > 0 &&
        shells.every(
          (candidate) => candidate.projectId === project.id && candidate.worktreePath === null,
        )
      ) &&
      (query === "" ||
        foldSearchText(project.title).includes(query) ||
        foldSearchText(project.workspaceRoot).includes(query)),
  );
  const projects = sortMoveTargetProjects(filteredProjects, recentTargetIds);
  const move = useAtomCommand(projectEnvironment.moveThreadWorkspace, { reportFailure: false });
  const [selection, setSelection] = useState<ProjectId | "scratch" | null>(null);
  const [folderMode, setFolderMode] = useState<ThreadWorkspaceFolderMode>("switch");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // A retry after a partial failure must not move the finished threads again.
  const [movedKeys, setMovedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const source = sources.length === 1 ? sources[0]!.source : undefined;
  const showScratch =
    query === "" &&
    !(shells.length > 0 && shells.every((candidate) => projectOf(candidate.projectId)?.isScratch));
  const selectedProject = projects.find((project) => project.id === selection);
  const relationships = selectedProject
    ? sources.map((entry) =>
        resolveThreadMoveFolderRelationship(entry.source, selectedProject.workspaceRoot),
      )
    : [];
  const folderRelationship =
    relationships.length > 0 && relationships.every((relationship) => relationship === "same")
      ? "same"
      : relationships.includes("different")
        ? "different"
        : "unknown";
  const targetFor = (threadSource: string | undefined) =>
    buildThreadWorkspaceMoveTarget({
      mode,
      showScratch,
      selection,
      selectedProject,
      source: threadSource,
      folderMode,
    });
  const target = targetFor(source);
  const searchLabel = gt`Search projects`;
  const close = () => closeThreadWorkspaceDialog(request);
  const openEditCurrentProjectFolder = () => {
    if (!current || current.isScratch || pending) return;
    close();
    openEditProjectWorkspaceDialog(scopeProjectRef(current.environmentId, current.id));
  };
  const submit = async () => {
    if (!target || pending) return;
    setPending(true);
    setError(null);
    const moved = new Set(movedKeys);
    let firstError: string | null = null;
    for (const entry of sources) {
      const key = scopedThreadKey(entry.ref);
      const entryTarget = targetFor(entry.source);
      if (moved.has(key) || !entryTarget) continue;
      const result = await move({
        environmentId: entry.ref.environmentId,
        input: { threadId: entry.ref.threadId, target: entryTarget },
      });
      if (result._tag === "Failure") {
        if (firstError === null) {
          firstError =
            errorDisplayMessage(squashAtomCommandFailure(result), m) ??
            gt`Could not change the workspace.`;
        }
        continue;
      }
      moved.add(key);
    }
    setPending(false);
    setMovedKeys(moved);
    if (moved.size > 0 && selectedProject) {
      rememberMoveTarget(thread.environmentId, selectedProject.id);
    }
    if (firstError !== null) {
      setError(
        isBulk
          ? gt`Moved ${{ moved: moved.size }} of ${{ total: sources.length }} threads. ${{ error: firstError }}`
          : firstError,
      );
      return;
    }
    toastManager.add({
      type: "success",
      title: isBulk
        ? gt`${plural(
            { count: moved.size },
            {
              one: part`${{ count: moved.size }} thread moved`,
              other: part`${{ count: moved.size }} threads moved`,
            },
          )}`
        : gt`Thread workspace updated`,
    });
    close();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) close();
      }}
    >
      <DialogPopup
        className="max-h-[min(36rem,80dvh)]"
        initialFocus={(openType) =>
          openType === "touch" ? true : (searchInputRef.current ?? true)
        }
        showCloseButton={!pending}
      >
        <DialogHeader className="shrink-0">
          <DialogTitle>
            {mode === "scratch" ? (
              <T>Continue without project</T>
            ) : isBulk ? (
              <T>
                Move <Var>{threads.length}</Var> threads to project
              </T>
            ) : (
              <T>Move thread to project</T>
            )}
          </DialogTitle>
          <DialogDescription>
            {mode === "scratch" ? (
              <T>This thread will continue in an empty folder. Its conversation stays here.</T>
            ) : isBulk ? (
              <T>Each conversation stays with its thread. Files stay in their current folders.</T>
            ) : (
              <T>The conversation stays with the thread. Files stay in their current folder.</T>
            )}
          </DialogDescription>
          {mode === "project" ? (
            <InputGroup>
              <InputGroupAddon>
                <SearchIcon aria-hidden="true" />
              </InputGroupAddon>
              <InputGroupInput
                ref={searchInputRef}
                type="search"
                aria-label={searchLabel}
                placeholder={searchLabel}
                value={search}
                onValueChange={setSearch}
                disabled={pending}
              />
            </InputGroup>
          ) : null}
        </DialogHeader>
        <DialogPanel>
          <form
            id="thread-workspace-form"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
            className="space-y-4"
          >
            {mode === "project" && source ? (
              <div className="space-y-1.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-medium">
                    <T>Current folder</T>
                  </div>
                  {current && !current.isScratch ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={pending}
                      onClick={openEditCurrentProjectFolder}
                    >
                      <FolderCogIcon className="size-3.5" aria-hidden />
                      <T>Change this project's folder instead</T>
                    </Button>
                  ) : null}
                </div>
                <code className="block break-all text-xs text-muted-foreground">{source}</code>
              </div>
            ) : null}
            {mode === "project" && (projects.length > 0 || showScratch) ? (
              <RadioGroup
                aria-label={gt`Destination project`}
                value={target ? selection : ""}
                onValueChange={(value) => {
                  setSelection(value as ProjectId | "scratch");
                  setFolderMode("switch");
                  setError(null);
                }}
                disabled={pending}
              >
                {projects.map((project) => (
                  <label
                    key={project.id}
                    className="flex cursor-pointer items-center gap-3 rounded-lg border border-border p-3"
                  >
                    <Radio value={project.id} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-medium">{project.title}</span>
                        {project.sharedWorkspace === true ? (
                          <Badge variant="secondary" size="sm">
                            <LayersIcon aria-hidden />
                            <T>Shared folder</T>
                          </Badge>
                        ) : null}
                      </span>
                      <span className="block break-all font-mono text-xs text-muted-foreground">
                        {project.workspaceRoot}
                      </span>
                    </span>
                  </label>
                ))}
                {showScratch ? (
                  <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-border p-3">
                    <Radio value="scratch" />
                    <span className="text-sm font-medium">
                      <T>No project</T>
                    </span>
                  </label>
                ) : null}
              </RadioGroup>
            ) : null}
            {mode === "project" && selectedProject && folderRelationship === "same" ? (
              <p
                role="status"
                className="flex items-center gap-2 rounded-md border border-border/70 bg-muted/40 px-3 py-2 text-xs text-muted-foreground"
              >
                <LayersIcon className="size-3.5 shrink-0" aria-hidden />
                <span>
                  <T>Both groups share this folder. Only the sidebar group changes.</T>
                </span>
              </p>
            ) : null}
            {mode === "project" && selectedProject && folderRelationship === "different" ? (
              <div className="space-y-2 rounded-lg border border-border/80 bg-muted/25 p-3">
                <div className="text-xs font-medium text-foreground">
                  <T>Working folder behavior</T>
                </div>
                <RadioGroup
                  aria-label={gt`Working folder behavior`}
                  value={folderMode}
                  onValueChange={(value) => {
                    if (value === "switch" || value === "keep-folder") {
                      setFolderMode(value);
                    }
                  }}
                  disabled={pending}
                >
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-background/80 p-2.5">
                    <Radio className="mt-0.5" value="switch" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">
                        <T>Switch working folder to destination</T>
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        <T>Continue in the destination group and its working folder.</T>
                      </span>
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border bg-background/80 p-2.5">
                    <Radio className="mt-0.5" value="keep-folder" />
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">
                        <T>Keep current working folder</T>
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        <T>
                          Move only to the destination sidebar group while continuing in the current
                          folder.
                        </T>
                      </span>
                    </span>
                  </label>
                </RadioGroup>
              </div>
            ) : null}
            {mode === "project" && projects.length === 0 && !showScratch ? (
              <p role="status" className="text-sm text-muted-foreground">
                <T>No matching projects.</T>
              </p>
            ) : null}
            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter className="shrink-0">
          <Button variant="outline" onClick={close} disabled={pending}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" form="thread-workspace-form" disabled={pending || target === null}>
            {pending ? (
              <T>Saving…</T>
            ) : mode === "scratch" ? (
              <T>Continue</T>
            ) : isBulk ? (
              <T>Move threads</T>
            ) : (
              <T>Move thread</T>
            )}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
