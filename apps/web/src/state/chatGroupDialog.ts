import {
  inferProjectTitleFromPath,
  normalizeProjectPathForComparison,
} from "@t3tools/client-runtime/state/projects";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId, ScopedProjectRef } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import { appAtomRegistry } from "../rpc/atomRegistry";

export type ChatGroupDialogRequest =
  | {
      readonly mode: "create";
      readonly environmentId?: EnvironmentId | null;
      readonly initialWorkspaceRoot?: string;
      readonly initialTitle?: string;
      readonly initialSharedWorkspace?: boolean;
      readonly id: number;
    }
  | {
      readonly mode: "edit-project";
      readonly projectRef: ScopedProjectRef;
      readonly id: number;
    };

export interface WorkspaceFolderSuggestion {
  readonly workspaceRoot: string;
  readonly label: string;
  readonly isShared: boolean;
  readonly isBrain: boolean;
  readonly sharedCount: number;
}

let nextChatGroupDialogId = 1;

export const chatGroupDialogAtom = Atom.make<ChatGroupDialogRequest | null>(null).pipe(
  Atom.keepAlive,
);

export function openCreateChatGroupDialog(options?: {
  readonly environmentId?: EnvironmentId | null;
  readonly initialWorkspaceRoot?: string;
  readonly initialTitle?: string;
  readonly initialSharedWorkspace?: boolean;
}): ChatGroupDialogRequest {
  const request: ChatGroupDialogRequest = {
    mode: "create",
    ...(options?.environmentId !== undefined ? { environmentId: options.environmentId } : {}),
    ...(options?.initialWorkspaceRoot !== undefined
      ? { initialWorkspaceRoot: options.initialWorkspaceRoot }
      : {}),
    ...(options?.initialTitle !== undefined ? { initialTitle: options.initialTitle } : {}),
    ...(options?.initialSharedWorkspace !== undefined
      ? { initialSharedWorkspace: options.initialSharedWorkspace }
      : {}),
    id: nextChatGroupDialogId++,
  };
  appAtomRegistry.set(chatGroupDialogAtom, request);
  return request;
}

export function openEditProjectWorkspaceDialog(
  projectRef: ScopedProjectRef,
): ChatGroupDialogRequest {
  const request: ChatGroupDialogRequest = {
    mode: "edit-project",
    projectRef,
    id: nextChatGroupDialogId++,
  };
  appAtomRegistry.set(chatGroupDialogAtom, request);
  return request;
}

/** Closes the dialog only while it still shows `request` (if provided). */
export function closeChatGroupDialog(request?: ChatGroupDialogRequest) {
  if (request === undefined || appAtomRegistry.get(chatGroupDialogAtom) === request) {
    appAtomRegistry.set(chatGroupDialogAtom, null);
  }
}

function isBrainPath(workspaceRoot: string, title: string): boolean {
  return workspaceRoot.toLowerCase().includes("brain") || title.toLowerCase().includes("brain");
}

/**
 * Builds deduplicated workspace folder suggestions for an environment, prioritizing
 * shared folders and paths containing "brain" so users can attach new chat groups in one click.
 */
export function buildWorkspaceFolderSuggestions(
  projects: ReadonlyArray<
    Pick<
      EnvironmentProject,
      "environmentId" | "title" | "workspaceRoot" | "sharedWorkspace" | "archivedAt" | "isScratch"
    >
  >,
  environmentId: EnvironmentId | null,
  limit = 6,
): WorkspaceFolderSuggestion[] {
  if (environmentId === null) return [];
  const byNormalizedPath = new Map<
    string,
    {
      workspaceRoot: string;
      label: string;
      isShared: boolean;
      isBrain: boolean;
      sharedCount: number;
    }
  >();

  for (const project of projects) {
    if (project.environmentId !== environmentId || project.archivedAt || project.isScratch) {
      continue;
    }
    const normalized = normalizeProjectPathForComparison(project.workspaceRoot);
    if (normalized.length === 0) continue;
    const projectIsShared = project.sharedWorkspace === true;
    const projectIsBrain = isBrainPath(project.workspaceRoot, project.title);
    const existing = byNormalizedPath.get(normalized);
    if (existing) {
      if (projectIsShared) {
        existing.isShared = true;
        existing.sharedCount += 1;
      }
      if (projectIsBrain) {
        existing.isBrain = true;
      }
      continue;
    }
    byNormalizedPath.set(normalized, {
      workspaceRoot: project.workspaceRoot,
      label: inferProjectTitleFromPath(project.workspaceRoot) || project.title,
      isShared: projectIsShared,
      isBrain: projectIsBrain,
      sharedCount: projectIsShared ? 1 : 0,
    });
  }

  return [...byNormalizedPath.values()]
    .toSorted((left, right) => {
      const leftPriority = (left.isShared ? 2 : 0) + (left.isBrain ? 1 : 0);
      const rightPriority = (right.isShared ? 2 : 0) + (right.isBrain ? 1 : 0);
      if (leftPriority !== rightPriority) return rightPriority - leftPriority;
      if (left.sharedCount !== right.sharedCount) return right.sharedCount - left.sharedCount;
      return (
        left.label.localeCompare(right.label) ||
        left.workspaceRoot.localeCompare(right.workspaceRoot)
      );
    })
    .slice(0, limit);
}

export function resolveDefaultCreateWorkspaceRoot(
  suggestions: ReadonlyArray<WorkspaceFolderSuggestion>,
  initialWorkspaceRoot?: string,
): string {
  const trimmedInitial = initialWorkspaceRoot?.trim();
  if (trimmedInitial) return trimmedInitial;
  const preferred = suggestions.find((suggestion) => suggestion.isShared || suggestion.isBrain);
  return preferred?.workspaceRoot ?? "";
}
