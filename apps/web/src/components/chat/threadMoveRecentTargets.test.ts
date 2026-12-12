import { describe, expect, it } from "vite-plus/test";

import { sortMoveTargetProjects } from "./threadMoveRecentTargets";

const project = (id: string, createdAt: string) => ({ id, createdAt });

describe("sortMoveTargetProjects", () => {
  const projects = [
    project("old", "2026-01-01T00:00:00.000Z"),
    project("newest", "2026-12-10T00:00:00.000Z"),
    project("middle", "2026-06-01T00:00:00.000Z"),
  ];

  it("puts the newest project first when nothing was used yet", () => {
    expect(sortMoveTargetProjects(projects, []).map((p) => p.id)).toEqual([
      "newest",
      "middle",
      "old",
    ]);
  });

  it("puts recently used targets first, in the order they were used", () => {
    expect(sortMoveTargetProjects(projects, ["old", "middle"]).map((p) => p.id)).toEqual([
      "old",
      "middle",
      "newest",
    ]);
  });

  it("ignores remembered ids that are no longer listed", () => {
    expect(sortMoveTargetProjects(projects, ["deleted", "middle"]).map((p) => p.id)).toEqual([
      "middle",
      "newest",
      "old",
    ]);
  });
});
