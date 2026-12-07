import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { describe, expect, it } from "vite-plus/test";

import { appAtomRegistry } from "../rpc/atomRegistry";
import {
  buildWorkspaceFolderSuggestions,
  chatGroupDialogAtom,
  closeChatGroupDialog,
  openCreateChatGroupDialog,
  openEditProjectWorkspaceDialog,
  resolveDefaultCreateWorkspaceRoot,
} from "./chatGroupDialog";

const ENV_LOCAL = EnvironmentId.make("env-local");
const ENV_REMOTE = EnvironmentId.make("env-remote");

describe("chatGroupDialog state", () => {
  it("opens create and edit requests and guards close against stale requests", () => {
    const first = openCreateChatGroupDialog({
      environmentId: ENV_LOCAL,
      initialWorkspaceRoot: "~/Brain",
    });
    expect(appAtomRegistry.get(chatGroupDialogAtom)).toEqual(first);
    expect(first.mode).toBe("create");

    const second = openEditProjectWorkspaceDialog(
      scopeProjectRef(ENV_LOCAL, ProjectId.make("project-notes")),
    );
    expect(appAtomRegistry.get(chatGroupDialogAtom)).toEqual(second);

    // Closing with a stale request keeps the newer dialog open.
    closeChatGroupDialog(first);
    expect(appAtomRegistry.get(chatGroupDialogAtom)).toEqual(second);

    closeChatGroupDialog(second);
    expect(appAtomRegistry.get(chatGroupDialogAtom)).toBeNull();
  });
});

describe("buildWorkspaceFolderSuggestions", () => {
  it("prioritizes shared and brain folders, deduplicates paths, and excludes scratch/archived", () => {
    const suggestions = buildWorkspaceFolderSuggestions(
      [
        {
          environmentId: ENV_LOCAL,
          title: "Alpha App",
          workspaceRoot: "/home/nays/Projeler/alpha",
          archivedAt: null,
        },
        {
          environmentId: ENV_LOCAL,
          title: "Differential Equations",
          workspaceRoot: "/home/nays/Brain",
          sharedWorkspace: true,
          archivedAt: null,
        },
        {
          environmentId: ENV_LOCAL,
          title: "Logic Design",
          workspaceRoot: "/home/nays/Brain/",
          sharedWorkspace: true,
          archivedAt: null,
        },
        {
          environmentId: ENV_LOCAL,
          title: "Shared Notes",
          workspaceRoot: "/home/nays/Notes",
          sharedWorkspace: true,
          archivedAt: null,
        },
        {
          environmentId: ENV_LOCAL,
          title: "Brain Sandbox",
          workspaceRoot: "/home/nays/Projeler/brain-lab",
          archivedAt: null,
        },
        {
          environmentId: ENV_LOCAL,
          title: "Scratch",
          workspaceRoot: "/tmp/scratch",
          isScratch: true,
          archivedAt: null,
        },
        {
          environmentId: ENV_LOCAL,
          title: "Archived Brain",
          workspaceRoot: "/home/nays/OldBrain",
          archivedAt: "2026-01-01T00:00:00.000Z",
        },
        {
          environmentId: ENV_REMOTE,
          title: "Remote Brain",
          workspaceRoot: "/remote/Brain",
          sharedWorkspace: true,
          archivedAt: null,
        },
      ],
      ENV_LOCAL,
    );

    expect(suggestions.map((item) => item.workspaceRoot)).toEqual([
      "/home/nays/Brain",
      "/home/nays/Notes",
      "/home/nays/Projeler/brain-lab",
      "/home/nays/Projeler/alpha",
    ]);
    expect(suggestions[0]).toMatchObject({
      workspaceRoot: "/home/nays/Brain",
      label: "Brain",
      isShared: true,
      isBrain: true,
      sharedCount: 2,
    });
  });

  it("picks an explicit initial path first, then a shared/brain folder, else empty", () => {
    const withBrain = [
      {
        workspaceRoot: "/home/nays/Brain",
        label: "Brain",
        isShared: false,
        isBrain: true,
        sharedCount: 0,
      },
    ];
    expect(resolveDefaultCreateWorkspaceRoot(withBrain, "~/Custom")).toBe("~/Custom");
    expect(resolveDefaultCreateWorkspaceRoot(withBrain)).toBe("/home/nays/Brain");

    const regularOnly = [
      {
        workspaceRoot: "/home/nays/Projeler/app",
        label: "app",
        isShared: false,
        isBrain: false,
        sharedCount: 0,
      },
    ];
    expect(resolveDefaultCreateWorkspaceRoot(regularOnly)).toBe("");
  });
});
