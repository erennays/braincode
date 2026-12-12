import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { type Locator, page } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { chatGroupDialogAtom, closeChatGroupDialog } from "../../state/chatGroupDialog";
import { projectEnvironment } from "../../state/projects";
import {
  openThreadsWorkspaceDialog,
  openThreadWorkspaceDialog,
  threadWorkspaceDialogAtom,
} from "../../state/threadWorkspace";

const mocks = vi.hoisted(() => ({
  projects: [] as EnvironmentProject[],
  shell: null as EnvironmentThreadShell | null,
  extraShells: [] as EnvironmentThreadShell[],
  move: vi.fn(),
}));

vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => mocks.projects,
  useProject: (ref) =>
    ref
      ? (mocks.projects.find(
          (project) => project.environmentId === ref.environmentId && project.id === ref.projectId,
        ) ?? null)
      : null,
  useThreadShells: () => [...(mocks.shell ? [mocks.shell] : []), ...mocks.extraShells],
}));

vi.mock(import("../../state/use-atom-command"), () => ({
  useAtomCommand: ((command: unknown) =>
    command === projectEnvironment.moveThreadWorkspace
      ? mocks.move
      : async () => ({ _tag: "Success" })) as never,
}));

import {
  resolveThreadMoveFolderRelationship,
  ThreadWorkspaceDialogHost,
} from "./ThreadWorkspaceDialog";

const ENV_ID = EnvironmentId.make("env-local");
const THREAD_ID = ThreadId.make("thread-1");
const PROJECT_NOTES_ID = ProjectId.make("project-notes");
const PROJECT_BRAIN_DIFF_ID = ProjectId.make("project-brain-diff");
const PROJECT_BRAIN_LOGIC_ID = ProjectId.make("project-brain-logic");

function makeProject(
  id: ProjectId,
  title: string,
  workspaceRoot: string,
  sharedWorkspace?: boolean,
): EnvironmentProject {
  return {
    environmentId: ENV_ID,
    id,
    title,
    workspaceRoot,
    ...(sharedWorkspace ? { sharedWorkspace: true } : {}),
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function makeShell(
  projectId: ProjectId,
  worktreePath: string | null = null,
  id: ThreadId = THREAD_ID,
): EnvironmentThreadShell {
  return {
    environmentId: ENV_ID,
    id,
    projectId,
    title: "Study thread",
    branch: null,
    worktreePath,
    runtime: { phase: "idle", activeRunId: null },
    modelSelection: { provider: "codex", model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    lineage: null,
    archivedAt: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    deletedAt: null,
  } as unknown as EnvironmentThreadShell;
}

// Base UI's modal backdrop sits over the popup in tests, so click the element directly.
async function press(locator: Locator) {
  await expect.element(locator).toBeVisible();
  (locator.element() as HTMLElement).click();
}

describe("ThreadWorkspaceDialog", () => {
  it("classifies source vs destination folder relationships cleanly", () => {
    expect(resolveThreadMoveFolderRelationship("/home/nays/Brain", "/home/nays/Brain/")).toBe(
      "same",
    );
    expect(
      resolveThreadMoveFolderRelationship("/home/nays/Projeler/notlar", "/home/nays/Brain"),
    ).toBe("different");
    expect(resolveThreadMoveFolderRelationship(undefined, "/home/nays/Brain")).toBe("unknown");
  });

  it("moves every selected thread and retries only the ones that failed", async () => {
    const secondThreadId = ThreadId.make("thread-2");
    mocks.projects = [
      makeProject(PROJECT_NOTES_ID, "notlar", "/home/nays/Projeler/notlar"),
      makeProject(PROJECT_BRAIN_DIFF_ID, "Differential Equations", "/home/nays/Brain"),
    ];
    mocks.shell = makeShell(PROJECT_NOTES_ID);
    mocks.extraShells = [makeShell(PROJECT_NOTES_ID, null, secondThreadId)];
    mocks.move
      .mockReset()
      .mockResolvedValueOnce({ _tag: "Success", value: undefined })
      .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("busy"))))
      .mockResolvedValue({ _tag: "Success", value: undefined });
    closeChatGroupDialog();
    appAtomRegistry.set(threadWorkspaceDialogAtom, null);

    await using _screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ThreadWorkspaceDialogHost />
      </RegistryContext.Provider>,
    );
    await act(() => {
      openThreadsWorkspaceDialog([
        scopeThreadRef(ENV_ID, THREAD_ID),
        scopeThreadRef(ENV_ID, secondThreadId),
      ]);
    });

    await expect.element(page.getByText("Move 2 threads to project")).toBeVisible();
    await press(page.getByText("Differential Equations"));
    await press(page.getByRole("button", { name: "Move threads" }));
    await expect.element(page.getByText(/Moved 1 of 2 threads\./)).toBeVisible();

    await press(page.getByRole("button", { name: "Move threads" }));
    await expect.element(page.getByText("Move 2 threads to project")).not.toBeInTheDocument();
    expect(appAtomRegistry.get(threadWorkspaceDialogAtom)).toBeNull();
    expect(mocks.move.mock.calls.map(([call]) => call.input.threadId)).toEqual([
      THREAD_ID,
      secondThreadId,
      secondThreadId,
    ]);
    mocks.extraShells = [];
  });

  it("shows shared badge, folderMode radio options for different folders, and dispatches keep-folder", async () => {
    mocks.projects = [
      makeProject(PROJECT_NOTES_ID, "notlar", "/home/nays/Projeler/notlar"),
      makeProject(PROJECT_BRAIN_DIFF_ID, "Differential Equations", "/home/nays/Brain", true),
    ];
    mocks.shell = makeShell(PROJECT_NOTES_ID);
    mocks.move.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    closeChatGroupDialog();
    appAtomRegistry.set(threadWorkspaceDialogAtom, null);

    await using _screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ThreadWorkspaceDialogHost />
      </RegistryContext.Provider>,
    );
    await act(() => {
      openThreadWorkspaceDialog(scopeThreadRef(ENV_ID, THREAD_ID), "project");
    });

    await expect.element(page.getByText("Shared folder")).toBeVisible();
    await expect.element(page.getByText("/home/nays/Brain")).toBeVisible();

    await press(page.getByText("Differential Equations"));

    await expect.element(page.getByText("Switch working folder to destination")).toBeVisible();
    await expect.element(page.getByText("Keep current working folder")).toBeVisible();

    await press(page.getByText("Keep current working folder"));
    await press(page.getByRole("button", { name: "Move thread" }));

    expect(mocks.move).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: {
        threadId: THREAD_ID,
        target: {
          type: "project",
          projectId: PROJECT_BRAIN_DIFF_ID,
          folderMode: "keep-folder",
        },
      },
    });
  });

  it("shows shared-folder notice without folderMode radios when both groups share the same folder", async () => {
    mocks.projects = [
      makeProject(PROJECT_BRAIN_DIFF_ID, "Differential Equations", "/home/nays/Brain", true),
      makeProject(PROJECT_BRAIN_LOGIC_ID, "Logic Design", "/home/nays/Brain", true),
    ];
    mocks.shell = makeShell(PROJECT_BRAIN_DIFF_ID);
    mocks.move.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    closeChatGroupDialog();
    appAtomRegistry.set(threadWorkspaceDialogAtom, null);

    await using _screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ThreadWorkspaceDialogHost />
      </RegistryContext.Provider>,
    );
    await act(() => {
      openThreadWorkspaceDialog(scopeThreadRef(ENV_ID, THREAD_ID), "project");
    });

    await press(page.getByText("Logic Design"));

    await expect
      .element(page.getByText("Both groups share this folder. Only the sidebar group changes."))
      .toBeVisible();
    await expect
      .element(page.getByText("Switch working folder to destination"))
      .not.toBeInTheDocument();

    await press(page.getByRole("button", { name: "Move thread" }));

    expect(mocks.move).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: {
        threadId: THREAD_ID,
        target: {
          type: "project",
          projectId: PROJECT_BRAIN_LOGIC_ID,
        },
      },
    });
  });

  it("switches to the edit project folder dialog via the shortcut button", async () => {
    mocks.projects = [
      makeProject(PROJECT_NOTES_ID, "notlar", "/home/nays/Projeler/notlar"),
      makeProject(PROJECT_BRAIN_DIFF_ID, "Differential Equations", "/home/nays/Brain", true),
    ];
    mocks.shell = makeShell(PROJECT_NOTES_ID);
    closeChatGroupDialog();
    appAtomRegistry.set(threadWorkspaceDialogAtom, null);

    await using _screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ThreadWorkspaceDialogHost />
      </RegistryContext.Provider>,
    );
    await act(() => {
      openThreadWorkspaceDialog(scopeThreadRef(ENV_ID, THREAD_ID), "project");
    });

    await press(page.getByRole("button", { name: "Change this project's folder instead" }));

    expect(appAtomRegistry.get(threadWorkspaceDialogAtom)).toBeNull();
    expect(appAtomRegistry.get(chatGroupDialogAtom)).toMatchObject({
      mode: "edit-project",
      projectRef: scopeProjectRef(ENV_ID, PROJECT_NOTES_ID),
    });
    closeChatGroupDialog();
  });
});
