import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  ScopedThreadRef,
  ThreadWorkspaceDestination,
} from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

import {
  dispatchCommandPalette,
  isCommandPaletteMounted,
  useCommandPaletteStore,
} from "../commandPaletteStore";
import { registerThreadOverlay } from "../components/chat/threadOverlayRetention";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { projectEnvironment } from "./projects";
import { serverEnvironment } from "./server";

export const canMoveThreadWorkspaceAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make(
    (get) =>
      get(serverEnvironment.configValueAtom(environmentId))?.environment.capabilities
        .threadWorkspaceMoves === true &&
      get(projectEnvironment.moveThreadWorkspace.permissionAtom(environmentId)),
  ),
);

export interface ThreadWorkspaceDialogRequest {
  /** One environment's threads; the first is the one the dialog describes. */
  readonly threads: readonly [ScopedThreadRef, ...ScopedThreadRef[]];
  readonly mode: "project" | "scratch";
}

export const threadWorkspaceDialogAtom = Atom.make<ThreadWorkspaceDialogRequest | null>(null).pipe(
  Atom.keepAlive,
);

registerThreadOverlay((threadKey) => {
  const current = appAtomRegistry.get(threadWorkspaceDialogAtom);
  if (
    current !== null &&
    !current.threads.some((thread) => scopedThreadKey(thread) === threadKey)
  ) {
    appAtomRegistry.set(threadWorkspaceDialogAtom, null);
  }
  const palette = useCommandPaletteStore.getState();
  if (
    palette.open &&
    palette.openIntent?.kind === "change-workspace-folder" &&
    scopedThreadKey(palette.openIntent.target.thread) !== threadKey
  ) {
    dispatchCommandPalette({ _tag: "SetOpen", open: false });
  }
});

export function openThreadWorkspaceDialog(
  thread: ScopedThreadRef,
  mode: ThreadWorkspaceDestination["type"],
) {
  if (mode === "directory" || mode === "project-directory") {
    if (isCommandPaletteMounted()) {
      dispatchCommandPalette({ _tag: "OpenWorkspaceFolder", target: { thread, mode } });
    }
    return;
  }
  appAtomRegistry.set(threadWorkspaceDialogAtom, { threads: [thread], mode });
}

export function openThreadsWorkspaceDialog(
  threads: readonly [ScopedThreadRef, ...ScopedThreadRef[]],
) {
  appAtomRegistry.set(threadWorkspaceDialogAtom, { threads, mode: "project" });
}

/** Closes the dialog only while it still shows `request`, so a late move result spares a newer one. */
export function closeThreadWorkspaceDialog(request: ThreadWorkspaceDialogRequest) {
  if (appAtomRegistry.get(threadWorkspaceDialogAtom) === request) {
    appAtomRegistry.set(threadWorkspaceDialogAtom, null);
  }
}

export function readCanMoveThreadWorkspace(environmentId: EnvironmentId) {
  return appAtomRegistry.get(canMoveThreadWorkspaceAtom(environmentId));
}
