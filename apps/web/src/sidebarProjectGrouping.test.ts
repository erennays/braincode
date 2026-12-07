import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildSidebarProjectSnapshots } from "./sidebarProjectGrouping";
import type { Project } from "./types";

const ENV_LOCAL = EnvironmentId.make("env-local");

function makeProject(overrides: Partial<Project> & { id: ProjectId; title: string }): Project {
  return {
    environmentId: ENV_LOCAL,
    workspaceRoot: "/home/nays/Brain",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("buildSidebarProjectSnapshots sharedWorkspace handling", () => {
  it("keeps multiple sharedWorkspace groups on the same folder separate and carries sharedWorkspace", () => {
    const projects: Project[] = [
      makeProject({
        id: ProjectId.make("project-diff"),
        title: "Differential Equations",
        workspaceRoot: "/home/nays/Brain",
        sharedWorkspace: true,
      }),
      makeProject({
        id: ProjectId.make("project-logic"),
        title: "Logic Design",
        workspaceRoot: "/home/nays/Brain",
        sharedWorkspace: true,
      }),
      makeProject({
        id: ProjectId.make("project-app"),
        title: "My App",
        workspaceRoot: "/home/nays/Projeler/my-app",
      }),
    ];

    const snapshots = buildSidebarProjectSnapshots({
      projects,
      settings: {
        sidebarProjectGroupingMode: "repository",
        sidebarProjectGroupingOverrides: {},
      },
      primaryEnvironmentId: ENV_LOCAL,
      resolveEnvironmentLabel: () => "Local",
    });

    expect(snapshots).toHaveLength(3);
    const diff = snapshots.find((group) => group.id === ProjectId.make("project-diff"));
    const logic = snapshots.find((group) => group.id === ProjectId.make("project-logic"));
    const app = snapshots.find((group) => group.id === ProjectId.make("project-app"));

    expect(diff?.sharedWorkspace).toBe(true);
    expect(logic?.sharedWorkspace).toBe(true);
    expect(diff?.projectKey).not.toBe(logic?.projectKey);
    expect(app?.sharedWorkspace).toBeUndefined();
  });
});
