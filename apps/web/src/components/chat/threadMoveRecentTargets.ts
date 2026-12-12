const STORAGE_KEY = "braincode:thread-move-recent-targets";
const MAX_RECENT = 8;

type RecentTargets = Record<string, ReadonlyArray<string>>;

function readAll(): RecentTargets {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, ReadonlyArray<string>> = {};
    for (const [environmentId, ids] of Object.entries(parsed)) {
      if (Array.isArray(ids)) {
        result[environmentId] = ids.filter((id): id is string => typeof id === "string");
      }
    }
    return result;
  } catch {
    return {};
  }
}

/** Project ids the user last moved threads into, most recent first. */
export function readRecentMoveTargets(environmentId: string): ReadonlyArray<string> {
  return readAll()[environmentId] ?? [];
}

export function rememberMoveTarget(environmentId: string, projectId: string): void {
  try {
    const all = readAll();
    const previous = all[environmentId] ?? [];
    all[environmentId] = [projectId, ...previous.filter((id) => id !== projectId)].slice(
      0,
      MAX_RECENT,
    );
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage can be unavailable (private window, blocked site data); ordering is a convenience.
  }
}

/**
 * Recently used move targets come first, in the order they were used.
 * The rest follow newest project first, so a folder that was just added sits near the top.
 */
export function sortMoveTargetProjects<
  T extends { readonly id: string; readonly createdAt: string },
>(projects: ReadonlyArray<T>, recentIds: ReadonlyArray<string>): T[] {
  const rank = new Map(recentIds.map((id, index) => [id, index]));
  return projects.toSorted((a, b) => {
    const rankA = rank.get(a.id);
    const rankB = rank.get(b.id);
    if (rankA !== undefined || rankB !== undefined) {
      return (rankA ?? Number.POSITIVE_INFINITY) - (rankB ?? Number.POSITIVE_INFINITY);
    }
    return b.createdAt.localeCompare(a.createdAt);
  });
}
