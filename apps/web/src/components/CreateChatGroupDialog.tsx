import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { canCreateProjectInEnvironment } from "@t3tools/client-runtime/operations/projects";
import { derivePhysicalProjectKey } from "@t3tools/client-runtime/state/project-grouping";
import {
  normalizeProjectPathForComparison,
  resolveProjectPathForDispatch,
} from "@t3tools/client-runtime/state/projects";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { resolveEnvironmentMachineKind, type EnvironmentId } from "@t3tools/contracts";
import { resolvePastedPath } from "@t3tools/shared/path";
import { T, useGT, useMessages, Var } from "gt-react";
import { FolderIcon, LayersIcon } from "lucide-react";
import { useId, useRef, useState } from "react";

import { m } from "../i18n/messages";
import { updateClientSettings, useClientSettings } from "../hooks/useSettings";
import { cn, newProjectId } from "../lib/utils";
import {
  isProjectAccentColorId,
  PROJECT_ACCENT_COLOR_IDS,
  PROJECT_ACCENT_COLORS,
  setProjectAccentColor,
  type ProjectAccentColorId,
} from "../state/sidebarOrganization";
import {
  buildWorkspaceFolderSuggestions,
  chatGroupDialogAtom,
  closeChatGroupDialog,
  resolveDefaultCreateWorkspaceRoot,
  type ChatGroupDialogRequest,
} from "../state/chatGroupDialog";
import { useProject, useProjects } from "../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../state/environments";
import { projectEnvironment } from "../state/projects";
import { useAtomCommand } from "../state/use-atom-command";
import { useUiStateStore } from "../uiStateStore";
import { EnvironmentMachineIcon } from "./EnvironmentMachineIcon";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "./ui/select";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";
import { toastManager } from "./ui/toast";

export function ChatGroupDialogHost() {
  const request = useAtomValue(chatGroupDialogAtom);
  return request === null ? null : <CreateChatGroupDialog key={request.id} request={request} />;
}

function CreateChatGroupDialog({ request }: { readonly request: ChatGroupDialogRequest }) {
  const gt = useGT();
  const messages = useMessages();
  const id = useId();
  const titleInputRef = useRef<HTMLInputElement>(null);
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const projects = useProjects();
  const projectAccentColors = useClientSettings((settings) => settings.projectAccentColors);
  const editingProject = useProject(request.mode === "edit-project" ? request.projectRef : null);
  const editingProjectKey =
    request.mode === "edit-project" && editingProject
      ? derivePhysicalProjectKey(editingProject)
      : null;

  const connectedEnvironments = environments.filter((environment) =>
    canCreateProjectInEnvironment(environment.connection.phase),
  );
  const initialEnvironmentId: EnvironmentId | null =
    request.mode === "edit-project"
      ? request.projectRef.environmentId
      : (request.environmentId ??
        (primaryEnvironmentId &&
        connectedEnvironments.some(
          (environment) => environment.environmentId === primaryEnvironmentId,
        )
          ? primaryEnvironmentId
          : (connectedEnvironments[0]?.environmentId ?? null)));

  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(
    initialEnvironmentId,
  );
  const activeEnvironmentId =
    request.mode === "edit-project"
      ? request.projectRef.environmentId
      : (connectedEnvironments.find(
          (environment) => environment.environmentId === selectedEnvironmentId,
        )?.environmentId ??
        connectedEnvironments[0]?.environmentId ??
        selectedEnvironmentId);

  const activeEnvironment = environments.find(
    (environment) => environment.environmentId === activeEnvironmentId,
  );
  const configuredBrainVaultPath =
    activeEnvironment?.serverConfig?.settings?.brainVaultPath?.trim() ?? "";
  const baseSuggestions = buildWorkspaceFolderSuggestions(projects, activeEnvironmentId);
  const suggestions =
    configuredBrainVaultPath.length > 0 &&
    !baseSuggestions.some(
      (entry) =>
        normalizeProjectPathForComparison(entry.workspaceRoot) ===
        normalizeProjectPathForComparison(configuredBrainVaultPath),
    )
      ? [
          {
            workspaceRoot: configuredBrainVaultPath,
            label: gt`Brain`,
            isShared: true,
            isBrain: true,
            sharedCount: 0,
          },
          ...baseSuggestions,
        ].slice(0, 6)
      : baseSuggestions;

  const [title, setTitle] = useState(() =>
    request.mode === "edit-project" ? (editingProject?.title ?? "") : (request.initialTitle ?? ""),
  );
  const [workspaceRoot, setWorkspaceRoot] = useState(() =>
    request.mode === "edit-project"
      ? (editingProject?.workspaceRoot ?? "")
      : resolveDefaultCreateWorkspaceRoot(suggestions, request.initialWorkspaceRoot),
  );
  const [sharedWorkspace, setSharedWorkspace] = useState(() =>
    request.mode === "edit-project"
      ? editingProject?.sharedWorkspace === true
      : (request.initialSharedWorkspace ?? true),
  );
  const [accentColor, setAccentColor] = useState<ProjectAccentColorId | null>(() => {
    if (editingProjectKey === null) return null;
    const existing = projectAccentColors[editingProjectKey];
    return isProjectAccentColorId(existing) ? existing : null;
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const createProject = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const updateProject = useAtomCommand(projectEnvironment.update, { reportFailure: false });

  const isEditMode = request.mode === "edit-project";
  const normalizedWorkspaceRoot = normalizeProjectPathForComparison(workspaceRoot);
  const trimmedTitle = title.trim();
  const trimmedWorkspaceRoot = workspaceRoot.trim();
  const unavailable =
    (isEditMode && editingProject === null) || (!isEditMode && activeEnvironmentId === null);
  const canSubmit =
    !pending && !unavailable && trimmedTitle.length > 0 && trimmedWorkspaceRoot.length > 0;

  const close = () => closeChatGroupDialog(request);

  const submit = async () => {
    if (!canSubmit || activeEnvironmentId === null) return;
    const platform = activeEnvironment?.serverConfig?.environment.platform.os ?? "";
    const resolvedWorkspaceRoot = resolveProjectPathForDispatch(
      trimmedWorkspaceRoot,
      activeEnvironment?.serverConfig?.cwd,
      platform,
    );
    if (resolvedWorkspaceRoot.length === 0) {
      setError(gt`Enter a working folder path.`);
      return;
    }

    setPending(true);
    setError(null);

    if (request.mode === "edit-project") {
      const result = await updateProject({
        environmentId: request.projectRef.environmentId,
        input: {
          projectId: request.projectRef.projectId,
          ...(trimmedTitle !== editingProject?.title ? { title: trimmedTitle } : {}),
          workspaceRoot: resolvedWorkspaceRoot,
          sharedWorkspace,
        },
      });
      setPending(false);
      if (result._tag === "Failure") {
        setError(
          errorDisplayMessage(squashAtomCommandFailure(result), m) ??
            gt`Could not update the working folder.`,
        );
        return;
      }
      const updatedProjectKey = derivePhysicalProjectKey({
        environmentId: request.projectRef.environmentId,
        id: request.projectRef.projectId,
        workspaceRoot: resolvedWorkspaceRoot,
        sharedWorkspace,
      });
      let nextColors = projectAccentColors;
      if (editingProjectKey && editingProjectKey !== updatedProjectKey) {
        nextColors = setProjectAccentColor(nextColors, editingProjectKey, null);
      }
      updateClientSettings({
        projectAccentColors: setProjectAccentColor(nextColors, updatedProjectKey, accentColor),
      });
      toastManager.add({
        type: "success",
        title: gt`Working folder updated`,
      });
      close();
      return;
    }

    const projectId = newProjectId();
    const result = await createProject({
      environmentId: activeEnvironmentId,
      input: {
        projectId,
        title: trimmedTitle,
        workspaceRoot: resolvedWorkspaceRoot,
        sharedWorkspace,
        createWorkspaceRootIfMissing: !sharedWorkspace,
        defaultModelSelection: null,
      },
    });
    setPending(false);
    if (result._tag === "Failure") {
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), m) ??
          gt`Could not create the chat group.`,
      );
      return;
    }
    const projectKey = derivePhysicalProjectKey({
      environmentId: activeEnvironmentId,
      id: projectId,
      workspaceRoot: resolvedWorkspaceRoot,
      sharedWorkspace,
    });
    if (accentColor !== null) {
      updateClientSettings({
        projectAccentColors: setProjectAccentColor(projectAccentColors, projectKey, accentColor),
      });
    }
    useUiStateStore.getState().setProjectExpanded(projectKey, true);
    toastManager.add({
      type: "success",
      title: sharedWorkspace ? gt`Chat group created` : gt`Project added`,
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
        className="sm:max-w-lg"
        initialFocus={(openType) => (openType === "touch" ? true : (titleInputRef.current ?? true))}
        showCloseButton={!pending}
      >
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {isEditMode ? <T>Working folder & shared mode</T> : <T>New chat group</T>}
            </DialogTitle>
            <DialogDescription>
              {isEditMode ? (
                <T>
                  Change the name, working folder, or shared folder mode for{" "}
                  <Var>{editingProject?.title ?? ""}</Var>.
                </T>
              ) : (
                <T>
                  Create a sidebar chat group backed by a folder. Multiple groups can share the same
                  folder without merging.
                </T>
              )}
            </DialogDescription>
          </DialogHeader>

          <DialogPanel>
            {!isEditMode && connectedEnvironments.length > 1 ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-environment`}>
                  <T>Environment</T>
                </Label>
                <Select
                  value={activeEnvironmentId}
                  onValueChange={(value) => {
                    if (!value) return;
                    const nextEnvironmentId = value as EnvironmentId;
                    setSelectedEnvironmentId(nextEnvironmentId);
                    const nextSuggestions = buildWorkspaceFolderSuggestions(
                      projects,
                      nextEnvironmentId,
                    );
                    if (
                      trimmedWorkspaceRoot.length === 0 ||
                      suggestions.some(
                        (suggestion) =>
                          normalizeProjectPathForComparison(suggestion.workspaceRoot) ===
                          normalizedWorkspaceRoot,
                      )
                    ) {
                      setWorkspaceRoot(resolveDefaultCreateWorkspaceRoot(nextSuggestions));
                    }
                    setError(null);
                  }}
                  items={connectedEnvironments.map((environment) => ({
                    value: environment.environmentId,
                    label: environment.label,
                  }))}
                  disabled={pending}
                >
                  <SelectTrigger id={`${id}-environment`} size="sm" aria-label={gt`Environment`}>
                    {activeEnvironment ? (
                      <EnvironmentMachineIcon
                        kind={resolveEnvironmentMachineKind(activeEnvironment.serverConfig)}
                        className="size-3.5"
                      />
                    ) : null}
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {connectedEnvironments.map((environment) => (
                      <SelectItem key={environment.environmentId} value={environment.environmentId}>
                        <span className="inline-flex items-center gap-1.5">
                          <EnvironmentMachineIcon
                            kind={resolveEnvironmentMachineKind(environment.serverConfig)}
                            className="size-3.5"
                          />
                          {environment.label}
                        </span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}

            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-title`}>
                <T>Group name</T>
              </Label>
              <Input
                ref={titleInputRef}
                id={`${id}-title`}
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                  setError(null);
                }}
                placeholder={gt`e.g. Differential Equations, Logic Design`}
                disabled={pending || unavailable}
                autoComplete="off"
                required
              />
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-workspace-root`}>
                <T>Working folder</T>
              </Label>
              <Input
                id={`${id}-workspace-root`}
                value={workspaceRoot}
                onChange={(event) => {
                  setWorkspaceRoot(resolvePastedPath(workspaceRoot, event.target.value));
                  setError(null);
                }}
                placeholder={gt`e.g. ~/Brain`}
                disabled={pending || unavailable}
                spellCheck={false}
                autoComplete="off"
                required
              />
              {suggestions.length > 0 ? (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs text-muted-foreground">
                    <T>Quick pick from existing folders</T>
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {suggestions.map((suggestion) => {
                      const isSelected =
                        normalizedWorkspaceRoot.length > 0 &&
                        normalizeProjectPathForComparison(suggestion.workspaceRoot) ===
                          normalizedWorkspaceRoot;
                      return (
                        <SharedTooltipTrigger
                          key={suggestion.workspaceRoot}
                          render={
                            <button
                              type="button"
                              disabled={pending || unavailable}
                              aria-pressed={isSelected}
                              onClick={() => {
                                setWorkspaceRoot(suggestion.workspaceRoot);
                                setError(null);
                              }}
                              className={cn(
                                "inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors disabled:pointer-events-none disabled:opacity-60",
                                isSelected
                                  ? "border-primary bg-primary/10 text-foreground"
                                  : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
                              )}
                            />
                          }
                          label={suggestion.workspaceRoot}
                        >
                          {suggestion.isShared || suggestion.isBrain ? (
                            <LayersIcon className="size-3 shrink-0" aria-hidden />
                          ) : (
                            <FolderIcon className="size-3 shrink-0" aria-hidden />
                          )}
                          <span className="truncate font-medium">{suggestion.label}</span>
                          <span className="hidden truncate font-mono text-2xs opacity-70 sm:inline">
                            {suggestion.workspaceRoot}
                          </span>
                        </SharedTooltipTrigger>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-3">
              <Checkbox
                className="mt-0.5"
                checked={sharedWorkspace}
                disabled={pending || unavailable}
                onCheckedChange={(checked) => {
                  setSharedWorkspace(checked === true);
                  setError(null);
                }}
              />
              <span className="min-w-0 space-y-0.5">
                <span className="block text-sm font-medium text-foreground">
                  <T>Share this folder across multiple chat groups (e.g. ~/Brain)</T>
                </span>
                <span className="block text-xs text-muted-foreground">
                  {sharedWorkspace ? (
                    <T>
                      Keeps this group separate in the sidebar even when other groups use the same
                      folder.
                    </T>
                  ) : isEditMode ? (
                    <T>Uses an existing folder as a standard single-folder project.</T>
                  ) : (
                    <T>
                      Uses this folder as a standard single-folder project and creates the directory
                      if missing.
                    </T>
                  )}
                </span>
              </span>
            </label>

            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-foreground">
                <T>Group color</T>
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={pending || unavailable}
                  aria-pressed={accentColor === null}
                  onClick={() => setAccentColor(null)}
                  className={cn(
                    "cursor-pointer rounded-full border px-2.5 py-1 text-xs transition-colors",
                    accentColor === null
                      ? "border-primary bg-primary/10 font-medium text-foreground"
                      : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  <T>None</T>
                </button>
                {PROJECT_ACCENT_COLOR_IDS.map((colorId) => {
                  const spec = PROJECT_ACCENT_COLORS[colorId];
                  const selected = accentColor === colorId;
                  return (
                    <SharedTooltipTrigger
                      key={colorId}
                      render={
                        <button
                          type="button"
                          disabled={pending || unavailable}
                          aria-label={messages(spec.label)}
                          aria-pressed={selected}
                          onClick={() => setAccentColor(colorId)}
                          className={cn(
                            "flex size-6 cursor-pointer items-center justify-center rounded-full border transition-transform hover:scale-105",
                            selected
                              ? cn(
                                  "border-foreground ring-2 ring-offset-1 ring-offset-background",
                                  spec.ringClassName,
                                )
                              : "border-border/80",
                          )}
                        />
                      }
                      label={messages(spec.label)}
                    >
                      <span className={cn("size-3.5 rounded-full", spec.dotClassName)} />
                    </SharedTooltipTrigger>
                  );
                })}
              </div>
            </div>

            {unavailable ? (
              <p role="status" className="text-sm text-muted-foreground">
                {isEditMode ? (
                  <T>This project is no longer available.</T>
                ) : (
                  <T>No connected environment is available to create a chat group.</T>
                )}
              </p>
            ) : null}

            {error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null}
          </DialogPanel>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={close} disabled={pending}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              {pending ? (
                <T>Saving…</T>
              ) : isEditMode ? (
                <T>Save changes</T>
              ) : sharedWorkspace ? (
                <T>Create chat group</T>
              ) : (
                <T>Add project</T>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
