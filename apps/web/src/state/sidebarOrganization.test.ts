import { describe, expect, it } from "vite-plus/test";
import {
  addThreadTag,
  collectAllThreadTags,
  normalizeThreadTag,
  removeThreadTag,
  resolveProjectAccentColor,
  setProjectAccentColor,
  threadMatchesTagFilter,
} from "./sidebarOrganization";

describe("sidebarOrganization", () => {
  it("stores and clears project accent colors safely", () => {
    const step1 = setProjectAccentColor({}, "env:p1", "violet");
    expect(resolveProjectAccentColor(step1, "env:p1")?.id).toBe("violet");
    expect(resolveProjectAccentColor(step1, "env:other")).toBeNull();

    const step2 = setProjectAccentColor(step1, "env:p1", null);
    expect(step2).toEqual({});
  });

  it("normalizes, adds, removes, collects, and filters thread tags", () => {
    expect(normalizeThreadTag("  #Bug Fix  ")).toBe("bug-fix");
    expect(normalizeThreadTag("   ")).toBe("");

    const step1 = addThreadTag({}, "env:t1", "Urgent Bug");
    const step2 = addThreadTag(step1, "env:t2", "urgent-bug");
    const step3 = addThreadTag(step2, "env:t1", "review");

    expect(collectAllThreadTags(step3)).toEqual(["urgent-bug", "review"]);
    expect(threadMatchesTagFilter(step3, "env:t1", "review")).toBe(true);
    expect(threadMatchesTagFilter(step3, "env:t2", "review")).toBe(false);
    expect(threadMatchesTagFilter(step3, "env:t2", null)).toBe(true);

    const step4 = removeThreadTag(step3, "env:t1", "review");
    expect(collectAllThreadTags(step4)).toEqual(["urgent-bug"]);
  });
});
