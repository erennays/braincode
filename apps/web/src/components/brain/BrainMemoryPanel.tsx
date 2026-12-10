import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";
import {
  AlertTriangle,
  Brain,
  Eye,
  FilePlus2,
  FolderPlus,
  GitBranch,
  Link2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useState, type KeyboardEvent } from "react";

import ChatMarkdown from "../ChatMarkdown";
import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { cn } from "~/lib/utils";
import { readLocalApi } from "~/localApi";
import { environmentPresentations } from "~/state/presentation";
import {
  brainEnvironment,
  isWorkspaceInsideBrainVault,
  slugifyBrainProjectName,
} from "~/state/brain";
import { useEnvironmentQuery } from "~/state/query";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

interface BrainMemoryPanelProps {
  readonly environmentId: EnvironmentId;
  readonly projectName: string | null;
  readonly workspaceRoot: string | undefined;
  readonly onOpenSettings?: () => void;
}

const FOLDER_NOTE_FALLBACK = "Projects";

function BrainMemoryPanel({
  environmentId,
  projectName,
  workspaceRoot,
  onOpenSettings,
}: BrainMemoryPanelProps) {
  const gt = useGT();
  const configuredSettingPath = useAtomValue(
    environmentPresentations.serverConfigsAtom,
    (configs) => configs.get(environmentId)?.settings?.brainVaultPath ?? "",
  );

  const [setupPath, setSetupPath] = useState(() => configuredSettingPath || "~/Brain");
  const [searchQuery, setSearchQuery] = useState("");
  const [manualSelectedPath, setManualSelectedPath] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [draftEdits, setDraftEdits] = useState<Readonly<Record<string, string>>>({});
  const [newNoteOpen, setNewNoteOpen] = useState(false);
  const [newNotePath, setNewNotePath] = useState("");

  const listQuery = useEnvironmentQuery(
    brainEnvironment.listNotes({
      environmentId,
      input: {
        ...(searchQuery.trim().length > 0 ? { query: searchQuery.trim() } : {}),
        ...(projectName ? { projectName } : {}),
      },
    }),
  );

  const vault = listQuery.data?.vault ?? null;
  const notes = listQuery.data?.notes ?? [];
  const matchedProjectNote = listQuery.data?.matchedProjectNote ?? null;
  const defaultProjectsFolder = listQuery.data?.defaultProjectsFolder ?? FOLDER_NOTE_FALLBACK;

  const selectedPath =
    manualSelectedPath && notes.some((note) => note.relativePath === manualSelectedPath)
      ? manualSelectedPath
      : (matchedProjectNote ?? notes[0]?.relativePath ?? null);

  const noteQuery = useEnvironmentQuery(
    vault?.exists && selectedPath
      ? brainEnvironment.readNote({ environmentId, input: { relativePath: selectedPath } })
      : null,
  );

  const initVaultCommand = useAtomCommand(brainEnvironment.initVault, { reportFailure: false });
  const writeNoteCommand = useAtomCommand(brainEnvironment.writeNote, { reportFailure: false });
  const revertNoteCommand = useAtomCommand(brainEnvironment.revertNote, { reportFailure: false });
  const updateSettingsCommand = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });

  const activeNote = noteQuery.data;
  const draftContent =
    selectedPath && selectedPath in draftEdits
      ? (draftEdits[selectedPath] ?? "")
      : (activeNote?.content ?? "");
  const hasUnsavedDraft =
    selectedPath !== null &&
    selectedPath in draftEdits &&
    draftEdits[selectedPath] !== (activeNote?.content ?? "");

  const workspaceInsideVault = isWorkspaceInsideBrainVault(
    workspaceRoot,
    vault?.resolvedPath ?? configuredSettingPath,
  );

  const refreshAll = () => {
    listQuery.refresh();
    if (selectedPath) {
      noteQuery.refresh();
    }
  };

  const handleConnectExisting = async () => {
    const trimmed = setupPath.trim();
    if (!trimmed) return;
    const result = await updateSettingsCommand({
      environmentId,
      input: { patch: { brainVaultPath: trimmed } },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to save Brain vault path`,
          description:
            error instanceof Error ? (errorDisplayMessage(error) ?? error.message) : String(error),
        }),
      );
      return;
    }
    listQuery.refresh();
  };

  const handleCreateStarterVault = async () => {
    const trimmed = setupPath.trim() || "~/Brain";
    const result = await initVaultCommand({
      environmentId,
      input: { path: trimmed, initGit: true },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Failed to create Brain vault`,
          description:
            error instanceof Error ? (errorDisplayMessage(error) ?? error.message) : String(error),
        }),
      );
      return;
    }
    listQuery.refresh();
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: gt`Brain vault ready`,
        description: trimmed,
      }),
    );
  };

  const handleSaveNote = async () => {
    if (!selectedPath) return;
    const result = await writeNoteCommand({
      environmentId,
      input: {
        relativePath: selectedPath,
        content: draftContent,
        ...(activeNote ? { expectedModifiedAtMs: activeNote.modifiedAtMs } : {}),
      },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Unable to save note`,
          description:
            error instanceof Error ? (errorDisplayMessage(error) ?? error.message) : String(error),
        }),
      );
      return;
    }
    setDraftEdits((current) => {
      const next = { ...current };
      delete next[selectedPath];
      return next;
    });
    refreshAll();
  };

  const handleRevertNote = async () => {
    if (!selectedPath) return;
    const api = readLocalApi();
    if (!api) return;
    const confirmed = await settlePromise(() =>
      api.dialogs.confirm(
        [
          gt`Revert "${{ path: selectedPath }}"?`,
          gt`All changes since the last Git commit will be lost, including edits made by agents.`,
        ].join("\n"),
        { variant: "destructive" },
      ),
    );
    if (confirmed._tag === "Failure" || !confirmed.value) return;
    const result = await revertNoteCommand({
      environmentId,
      input: { relativePath: selectedPath },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Unable to revert note`,
          description:
            error instanceof Error ? (errorDisplayMessage(error) ?? error.message) : String(error),
        }),
      );
      return;
    }
    setDraftEdits((current) => {
      const next = { ...current };
      delete next[selectedPath];
      return next;
    });
    refreshAll();
  };

  const handleCreateNote = async (targetRelativePath: string, initialContent: string) => {
    const normalized = targetRelativePath.trim().endsWith(".md")
      ? targetRelativePath.trim()
      : `${targetRelativePath.trim()}.md`;
    const result = await writeNoteCommand({
      environmentId,
      input: { relativePath: normalized, content: initialContent, expectedModifiedAtMs: null },
    });
    if (result._tag === "Failure") {
      const error = squashAtomCommandFailure(result);
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: gt`Unable to create note`,
          description:
            error instanceof Error ? (errorDisplayMessage(error) ?? error.message) : String(error),
        }),
      );
      return;
    }
    setNewNoteOpen(false);
    setNewNotePath("");
    setManualSelectedPath(normalized);
    setEditMode(true);
    listQuery.refresh();
  };

  const handleCreateProjectNote = () => {
    if (!projectName) return;
    const slug = slugifyBrainProjectName(projectName) || "project";
    const targetPath = `${defaultProjectsFolder}/${slug}.md`;
    const template = `# ${projectName}\n\n## Summary\n\n## Decisions\n\n## Next Steps\n`;
    void handleCreateNote(targetPath, template);
  };

  const handleEditorKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      if (hasUnsavedDraft) {
        void handleSaveNote();
      }
    }
  };

  if (listQuery.isPending && !vault) {
    return (
      <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
        {gt`Loading Brain vault…`}
      </div>
    );
  }

  if (!vault || !vault.exists || vault.configuredPath.trim().length === 0) {
    return (
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
        <div className="flex items-start gap-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-muted/40 text-foreground">
            <Brain className="size-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">{gt`Connect your Brain vault`}</h3>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {gt`Link an existing Obsidian or Markdown vault, or initialize a clean Brain folder. Code repositories stay separate under ~/Projeler.`}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <label
            className="text-xs font-medium text-muted-foreground"
            htmlFor="brain-vault-setup-path"
          >
            {gt`Brain vault folder`}
          </label>
          <Input
            id="brain-vault-setup-path"
            size="sm"
            value={setupPath}
            onChange={(event) => setSetupPath(event.target.value)}
            placeholder="~/Brain"
            spellCheck={false}
          />
          <div className="flex flex-wrap gap-2 pt-1">
            <Button size="xs" variant="outline" onClick={() => void handleConnectExisting()}>
              <Link2 className="size-3.5" />
              {gt`Connect existing folder`}
            </Button>
            <Button size="xs" onClick={() => void handleCreateStarterVault()}>
              <FolderPlus className="size-3.5" />
              {gt`Create new Brain vault`}
            </Button>
          </div>
        </div>

        <Alert variant="info" size="compact">
          <ShieldCheck className="size-4" />
          <AlertTitle>{gt`Protected vault structure`}</AlertTitle>
          <AlertDescription>
            {gt`System folders like .obsidian, .agents, .git, and automation scripts are locked and hidden from the editor so accidental edits cannot break your vault.`}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {/* Header status strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Brain className="size-3.5 shrink-0 text-primary" />
          <SharedTooltipTrigger
            render={
              <span className="truncate text-xs font-medium text-foreground">
                {vault.configuredPath || vault.resolvedPath}
              </span>
            }
            label={vault.resolvedPath ?? vault.configuredPath}
          />
          <SharedTooltipTrigger
            render={
              <span className="inline-flex items-center text-muted-foreground">
                <ShieldCheck className="size-3.5" />
              </span>
            }
            label={gt`System files (.obsidian, .agents, .git, scripts) are locked`}
          />
          {vault.isGitRepo ? (
            <Badge size="sm" variant={vault.changedFiles.length > 0 ? "warning" : "secondary"}>
              <GitBranch className="size-2.5" />
              {vault.changedFiles.length > 0
                ? gt`${{ count: vault.changedFiles.length }} changed`
                : gt`Git clean`}
            </Badge>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`New Brain note`}
            onClick={() => {
              setNewNoteOpen((open) => !open);
              if (!newNotePath) {
                setNewNotePath(`${defaultProjectsFolder}/new-note.md`);
              }
            }}
          >
            <FilePlus2 className="size-3.5" />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Refresh Brain vault`}
            onClick={refreshAll}
          >
            <RefreshCw className={cn("size-3.5", listQuery.isPending && "animate-spin")} />
          </Button>
        </div>
      </div>

      {/* Guardrail or linked project note banner */}
      {workspaceInsideVault ? (
        <div className="border-b px-3 py-2">
          <Alert variant="warning" size="compact">
            <AlertTriangle className="size-3.5" />
            <AlertTitle>{gt`Inside Brain vault`}</AlertTitle>
            <AlertDescription>
              <div className="flex items-center justify-between gap-2">
                <span>
                  {gt`Keep source-code repositories in a separate folder such as ~/Projeler.`}
                </span>
                {onOpenSettings ? (
                  <Button size="micro" variant="outline" onClick={onOpenSettings}>
                    {gt`Settings`}
                  </Button>
                ) : null}
              </div>
            </AlertDescription>
          </Alert>
        </div>
      ) : projectName ? (
        <div className="flex items-center justify-between gap-2 border-b bg-muted/25 px-3 py-1.5 text-xs">
          <span className="truncate text-muted-foreground">
            {matchedProjectNote
              ? gt`Linked note: ${{ path: matchedProjectNote }}`
              : gt`No Brain note yet for ${{ project: projectName }}`}
          </span>
          {matchedProjectNote ? (
            selectedPath !== matchedProjectNote ? (
              <Button
                size="micro"
                variant="outline"
                onClick={() => setManualSelectedPath(matchedProjectNote)}
              >
                {gt`Open`}
              </Button>
            ) : null
          ) : (
            <Button size="micro" variant="outline" onClick={handleCreateProjectNote}>
              {gt`Create project note`}
            </Button>
          )}
        </div>
      ) : null}

      {/* Inline new note bar */}
      {newNoteOpen ? (
        <div className="flex items-center gap-1.5 border-b bg-muted/20 px-3 py-2">
          <Input
            size="sm"
            value={newNotePath}
            onChange={(event) => setNewNotePath(event.target.value)}
            placeholder={gt`Projects/my-note.md`}
            className="flex-1"
            spellCheck={false}
          />
          <Button
            size="xs"
            disabled={newNotePath.trim().length === 0}
            onClick={() =>
              void handleCreateNote(
                newNotePath,
                `# ${newNotePath.trim().split("/").at(-1)?.replace(/\.md$/iu, "") ?? "Note"}\n\n`,
              )
            }
          >
            {gt`Create`}
          </Button>
        </div>
      ) : null}

      {/* Main split: note list + reader/editor */}
      <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
        {/* Note browser */}
        <div className="flex max-h-48 shrink-0 flex-col border-b sm:max-h-none sm:w-52 sm:border-r sm:border-b-0">
          <div className="flex items-center gap-1.5 border-b p-2">
            <Search className="size-3.5 shrink-0 text-muted-foreground" />
            <Input
              size="sm"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={gt`Search notes…`}
              className="flex-1"
            />
          </div>
          <ScrollArea className="min-h-0 flex-1">
            <div className="flex flex-col gap-0.5 p-1.5">
              {notes.length === 0 ? (
                <div className="px-2 py-4 text-center text-xs text-muted-foreground">
                  {gt`No Markdown notes matched.`}
                </div>
              ) : (
                notes.map((note) => {
                  const active = note.relativePath === selectedPath;
                  return (
                    <button
                      key={note.relativePath}
                      type="button"
                      onClick={() => setManualSelectedPath(note.relativePath)}
                      className={cn(
                        "flex flex-col items-start rounded-md px-2 py-1.5 text-left transition-colors",
                        active
                          ? "bg-accent text-accent-foreground"
                          : "text-foreground hover:bg-accent/50",
                      )}
                    >
                      <div className="flex w-full items-center gap-1.5">
                        <span className="truncate text-xs font-medium">{note.title}</span>
                        {note.isDirty ? (
                          <SharedTooltipTrigger
                            render={<span className="size-1.5 shrink-0 rounded-full bg-warning" />}
                            label={gt`Modified since last Git commit`}
                          />
                        ) : null}
                      </div>
                      <span className="w-full truncate text-3xs text-muted-foreground">
                        {note.relativePath}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </ScrollArea>
        </div>

        {/* Note viewer / editor */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {selectedPath === null ? (
            <div className="flex flex-1 items-center justify-center p-4 text-xs text-muted-foreground">
              {gt`Select a note from the list or create a new one.`}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-1.5">
                <SharedTooltipTrigger
                  render={
                    <span className="truncate text-xs font-medium text-muted-foreground">
                      {selectedPath}
                    </span>
                  }
                  label={selectedPath}
                />
                <div className="flex items-center gap-1">
                  {vault.isGitRepo && activeNote?.isDirty ? (
                    <SharedTooltipTrigger
                      render={
                        <Button
                          size="micro"
                          variant="outline"
                          onClick={() => void handleRevertNote()}
                        >
                          <RotateCcw className="size-3" />
                          {gt`Revert`}
                        </Button>
                      }
                      label={gt`Restore note to last Git commit`}
                    />
                  ) : null}
                  {editMode ? (
                    <Button size="micro" variant="outline" onClick={() => setEditMode(false)}>
                      <Eye className="size-3" />
                      {gt`Preview`}
                    </Button>
                  ) : (
                    <Button size="micro" variant="outline" onClick={() => setEditMode(true)}>
                      <Pencil className="size-3" />
                      {gt`Edit`}
                    </Button>
                  )}
                  {hasUnsavedDraft ? (
                    <Button size="micro" onClick={() => void handleSaveNote()}>
                      <Save className="size-3" />
                      {gt`Save`}
                    </Button>
                  ) : null}
                </div>
              </div>

              {editMode ? (
                <div className="flex min-h-0 flex-1 p-3">
                  <textarea
                    value={draftContent}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      setDraftEdits((current) => ({ ...current, [selectedPath]: nextValue }));
                    }}
                    onKeyDown={handleEditorKeyDown}
                    className="h-full min-h-48 w-full resize-none rounded-lg border border-input bg-background p-3 font-mono text-xs leading-relaxed text-foreground outline-none focus-visible:border-ring"
                    spellCheck={false}
                  />
                </div>
              ) : (
                <ScrollArea className="min-h-0 flex-1">
                  <div className="p-4">
                    {noteQuery.isPending && !activeNote ? (
                      <div className="text-xs text-muted-foreground">{gt`Loading note…`}</div>
                    ) : (
                      <ChatMarkdown
                        text={draftContent}
                        cwd={vault.resolvedPath ?? undefined}
                        environmentId={environmentId}
                      />
                    )}
                  </div>
                </ScrollArea>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default BrainMemoryPanel;
