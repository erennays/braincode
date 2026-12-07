import { msg } from "gt-react";

export const PROJECT_ACCENT_COLOR_IDS = [
  "slate",
  "rose",
  "amber",
  "emerald",
  "sky",
  "violet",
  "pink",
] as const;

export type ProjectAccentColorId = (typeof PROJECT_ACCENT_COLOR_IDS)[number];

export interface ProjectAccentColorSpec {
  readonly id: ProjectAccentColorId;
  readonly label: string;
  readonly dotClassName: string;
  readonly barClassName: string;
  readonly ringClassName: string;
}

export const PROJECT_ACCENT_COLORS: Readonly<Record<ProjectAccentColorId, ProjectAccentColorSpec>> =
  {
    slate: {
      id: "slate",
      label: msg("Slate"),
      dotClassName: "bg-slate-400",
      barClassName: "bg-slate-400/80",
      ringClassName: "ring-slate-400",
    },
    rose: {
      id: "rose",
      label: msg("Rose"),
      dotClassName: "bg-rose-500",
      barClassName: "bg-rose-500/85",
      ringClassName: "ring-rose-500",
    },
    amber: {
      id: "amber",
      label: msg("Amber"),
      dotClassName: "bg-amber-500",
      barClassName: "bg-amber-500/85",
      ringClassName: "ring-amber-500",
    },
    emerald: {
      id: "emerald",
      label: msg("Emerald"),
      dotClassName: "bg-emerald-500",
      barClassName: "bg-emerald-500/85",
      ringClassName: "ring-emerald-500",
    },
    sky: {
      id: "sky",
      label: msg("Sky"),
      dotClassName: "bg-sky-500",
      barClassName: "bg-sky-500/85",
      ringClassName: "ring-sky-500",
    },
    violet: {
      id: "violet",
      label: msg("Violet"),
      dotClassName: "bg-violet-500",
      barClassName: "bg-violet-500/85",
      ringClassName: "ring-violet-500",
    },
    pink: {
      id: "pink",
      label: msg("Pink"),
      dotClassName: "bg-pink-500",
      barClassName: "bg-pink-500/85",
      ringClassName: "ring-pink-500",
    },
  };

export function isProjectAccentColorId(
  value: string | null | undefined,
): value is ProjectAccentColorId {
  return (
    value !== null &&
    value !== undefined &&
    Object.prototype.hasOwnProperty.call(PROJECT_ACCENT_COLORS, value)
  );
}

export function resolveProjectAccentColor(
  map: Readonly<Record<string, string>>,
  projectKey: string,
): ProjectAccentColorSpec | null {
  const id = map[projectKey];
  return isProjectAccentColorId(id) ? PROJECT_ACCENT_COLORS[id] : null;
}

export function setProjectAccentColor(
  map: Readonly<Record<string, string>>,
  projectKey: string,
  color: ProjectAccentColorId | null,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(map)) {
    if (key === projectKey) continue;
    if (isProjectAccentColorId(value)) next[key] = value;
  }
  if (color !== null) {
    next[projectKey] = color;
  }
  return next;
}

const MAX_THREAD_TAG_LENGTH = 24;

export function normalizeThreadTag(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^#+/, "")
    .replace(/\s+/g, "-")
    .slice(0, MAX_THREAD_TAG_LENGTH)
    .replace(/^-+|-+$/g, "");
}

const EMPTY_TAGS: ReadonlyArray<string> = [];

export function getThreadTags(
  map: Readonly<Record<string, ReadonlyArray<string>>>,
  threadKey: string,
): ReadonlyArray<string> {
  return map[threadKey] ?? EMPTY_TAGS;
}

export function addThreadTag(
  map: Readonly<Record<string, ReadonlyArray<string>>>,
  threadKey: string,
  rawTag: string,
): Record<string, string[]> {
  const normalized = normalizeThreadTag(rawTag);
  const next: Record<string, string[]> = {};
  for (const [key, tags] of Object.entries(map)) {
    if (tags.length > 0) next[key] = [...tags];
  }
  if (normalized.length === 0) return next;
  const current = next[threadKey] ?? [];
  if (!current.includes(normalized)) {
    next[threadKey] = [...current, normalized];
  }
  return next;
}

export function removeThreadTag(
  map: Readonly<Record<string, ReadonlyArray<string>>>,
  threadKey: string,
  tag: string,
): Record<string, string[]> {
  const normalized = normalizeThreadTag(tag);
  const next: Record<string, string[]> = {};
  for (const [key, tags] of Object.entries(map)) {
    if (key === threadKey) continue;
    if (tags.length > 0) next[key] = [...tags];
  }
  const current = map[threadKey] ?? EMPTY_TAGS;
  const filtered = current.filter((candidate) => candidate !== normalized && candidate !== tag);
  if (filtered.length > 0) {
    next[threadKey] = filtered;
  }
  return next;
}

export function collectAllThreadTags(
  map: Readonly<Record<string, ReadonlyArray<string>>>,
): string[] {
  const counts = new Map<string, number>();
  for (const tags of Object.values(map)) {
    for (const tag of tags) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.keys()].sort((left, right) => {
    const diff = (counts.get(right) ?? 0) - (counts.get(left) ?? 0);
    return diff !== 0 ? diff : left.localeCompare(right);
  });
}

export function threadMatchesTagFilter(
  map: Readonly<Record<string, ReadonlyArray<string>>>,
  threadKey: string,
  activeTag: string | null,
): boolean {
  if (activeTag === null) return true;
  return (map[threadKey] ?? EMPTY_TAGS).includes(activeTag);
}
