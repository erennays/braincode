import { RegistryContext } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { type Locator, page, userEvent } from "vite-plus/test/browser";

import { act, render } from "../../test/render";
import {
  closeChatGroupDialog,
  openCreateChatGroupDialog,
  openEditProjectWorkspaceDialog,
} from "../state/chatGroupDialog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { projectEnvironment } from "../state/projects";

const mocks = vi.hoisted(() => ({
  projects: [] as EnvironmentProject[],
  create: vi.fn(),
  update: vi.fn(),
}));

vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => mocks.projects,
  useProject: (ref) =>
    ref
      ? (mocks.projects.find(
          (project) => project.environmentId === ref.environmentId && project.id === ref.projectId,
        ) ?? null)
      : null,
}));

vi.mock(import("../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({
    environments: [
      {
        environmentId: EnvironmentId.make("env-local"),
        label: "Local",
        connection: { phase: "connected" },
        entry: { target: { _tag: "PrimaryConnectionTarget" } },
        serverConfig: {
          cwd: "/home/nays",
          environment: { platform: { os: "linux" }, capabilities: {} },
          settings: {},
        },
      },
    ],
  })) as never,
  usePrimaryEnvironmentId: () => EnvironmentId.make("env-local"),
}));

vi.mock(import("../state/use-atom-command"), () => ({
  useAtomCommand: ((command: unknown) =>
    command === projectEnvironment.create
      ? mocks.create
      : command === projectEnvironment.update
        ? mocks.update
        : async () => ({ _tag: "Success" })) as never,
}));

import { ChatGroupDialogHost } from "./CreateChatGroupDialog";

const ENV_ID = EnvironmentId.make("env-local");
const PROJECT_BRAIN_ID = ProjectId.make("project-brain");
const PROJECT_NOTES_ID = ProjectId.make("project-notes");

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

// Base UI's modal backdrop sits over the popup in tests, so click the element directly.
async function press(locator: Locator) {
  await expect.element(locator).toBeVisible();
  (locator.element() as HTMLElement).click();
}

describe("CreateChatGroupDialog", () => {
  it("creates a shared chat group pre-filled with the Brain folder suggestion", async () => {
    mocks.projects = [
      makeProject(PROJECT_BRAIN_ID, "Brain", "/home/nays/Brain", true),
      makeProject(PROJECT_NOTES_ID, "notlar", "/home/nays/Projeler/notlar"),
    ];
    mocks.create.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    closeChatGroupDialog();

    await using _screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ChatGroupDialogHost />
      </RegistryContext.Provider>,
    );
    await act(() => {
      openCreateChatGroupDialog();
    });

    await expect.element(page.getByLabelText("Working folder")).toHaveValue("/home/nays/Brain");
    await userEvent.fill(page.getByLabelText("Group name"), "Differential Equations");
    await press(page.getByRole("button", { name: "Create chat group" }));

    expect(mocks.create).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: expect.objectContaining({
        title: "Differential Equations",
        workspaceRoot: "/home/nays/Brain",
        sharedWorkspace: true,
        createWorkspaceRootIfMissing: false,
        defaultModelSelection: null,
      }),
    });
  });

  it("allows unchecking shared mode to create a standard single-folder project", async () => {
    mocks.projects = [];
    mocks.create.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    closeChatGroupDialog();

    await using _screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ChatGroupDialogHost />
      </RegistryContext.Provider>,
    );
    await act(() => {
      openCreateChatGroupDialog();
    });

    await userEvent.fill(page.getByLabelText("Group name"), "Standalone");
    await userEvent.fill(page.getByLabelText("Working folder"), "~/Projeler/standalone");
    await press(page.getByText("Share this folder across multiple chat groups (e.g. ~/Brain)"));
    await press(page.getByRole("button", { name: "Add project" }));

    expect(mocks.create).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: expect.objectContaining({
        title: "Standalone",
        workspaceRoot: "~/Projeler/standalone",
        sharedWorkspace: false,
        createWorkspaceRootIfMissing: true,
        defaultModelSelection: null,
      }),
    });
  });

  it("converts an existing project to shared Brain folder mode in edit-project mode", async () => {
    mocks.projects = [
      makeProject(PROJECT_BRAIN_ID, "Brain", "/home/nays/Brain", true),
      makeProject(PROJECT_NOTES_ID, "notlar", "/home/nays/Projeler/notlar"),
    ];
    mocks.update.mockReset().mockResolvedValue({ _tag: "Success", value: undefined });
    closeChatGroupDialog();

    await using _screen = await render(
      <RegistryContext.Provider value={appAtomRegistry}>
        <ChatGroupDialogHost />
      </RegistryContext.Provider>,
    );
    await act(() => {
      openEditProjectWorkspaceDialog(scopeProjectRef(ENV_ID, PROJECT_NOTES_ID));
    });

    await expect.element(page.getByLabelText("Group name")).toHaveValue("notlar");
    await expect
      .element(page.getByLabelText("Working folder"))
      .toHaveValue("/home/nays/Projeler/notlar");

    await press(page.getByRole("button", { name: /Brain/ }));
    await press(page.getByText("Share this folder across multiple chat groups (e.g. ~/Brain)"));
    await press(page.getByRole("button", { name: "Save changes" }));

    expect(mocks.update).toHaveBeenCalledWith({
      environmentId: ENV_ID,
      input: {
        projectId: PROJECT_NOTES_ID,
        workspaceRoot: "/home/nays/Brain",
        sharedWorkspace: true,
      },
    });
  });
});
