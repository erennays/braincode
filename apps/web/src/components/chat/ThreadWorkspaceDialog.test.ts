import { ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildThreadWorkspaceMoveTarget,
  resolveThreadMoveFolderRelationship,
} from "./ThreadWorkspaceDialog";

const PROJECT_DIFF_ID = ProjectId.make("project-diff");
const PROJECT_LOGIC_ID = ProjectId.make("project-logic");

describe("resolveThreadMoveFolderRelationship", () => {
  it("detects same, different, and unknown folder relationships", () => {
    expect(resolveThreadMoveFolderRelationship("/home/nays/Brain", "/home/nays/Brain/")).toBe(
      "same",
    );
    expect(
      resolveThreadMoveFolderRelationship("/home/nays/Projeler/notlar", "/home/nays/Brain"),
    ).toBe("different");
    expect(resolveThreadMoveFolderRelationship(undefined, "/home/nays/Brain")).toBe("unknown");
  });
});

describe("buildThreadWorkspaceMoveTarget", () => {
  it("includes folderMode when source and destination folders differ", () => {
    expect(
      buildThreadWorkspaceMoveTarget({
        mode: "project",
        showScratch: true,
        selection: PROJECT_DIFF_ID,
        selectedProject: { id: PROJECT_DIFF_ID, workspaceRoot: "/home/nays/Brain" },
        source: "/home/nays/Projeler/notlar",
        folderMode: "switch",
      }),
    ).toEqual({
      type: "project",
      projectId: PROJECT_DIFF_ID,
      folderMode: "switch",
    });

    expect(
      buildThreadWorkspaceMoveTarget({
        mode: "project",
        showScratch: true,
        selection: PROJECT_DIFF_ID,
        selectedProject: { id: PROJECT_DIFF_ID, workspaceRoot: "/home/nays/Brain" },
        source: "/home/nays/Projeler/notlar",
        folderMode: "keep-folder",
      }),
    ).toEqual({
      type: "project",
      projectId: PROJECT_DIFF_ID,
      folderMode: "keep-folder",
    });
  });

  it("omits folderMode when both groups share the same folder", () => {
    expect(
      buildThreadWorkspaceMoveTarget({
        mode: "project",
        showScratch: true,
        selection: PROJECT_LOGIC_ID,
        selectedProject: { id: PROJECT_LOGIC_ID, workspaceRoot: "/home/nays/Brain/" },
        source: "/home/nays/Brain",
        folderMode: "keep-folder",
      }),
    ).toEqual({
      type: "project",
      projectId: PROJECT_LOGIC_ID,
    });
  });

  it("handles scratch mode and empty selection", () => {
    expect(
      buildThreadWorkspaceMoveTarget({
        mode: "scratch",
        showScratch: false,
        selection: null,
        selectedProject: undefined,
        source: "/home/nays/Brain",
        folderMode: "switch",
      }),
    ).toEqual({ type: "scratch" });

    expect(
      buildThreadWorkspaceMoveTarget({
        mode: "project",
        showScratch: true,
        selection: null,
        selectedProject: undefined,
        source: "/home/nays/Brain",
        folderMode: "switch",
      }),
    ).toBeNull();
  });
});
