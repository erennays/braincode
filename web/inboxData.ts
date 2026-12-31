import { post, type Project } from "./workspaceApi";

type User = { login: string };
export type Item = {
  number: number; title: string; author: User | null; state: string; createdAt: string; updatedAt: string;
  labels: { nodes: { name: string }[] }; assignees: { nodes: User[] }; comments: { totalCount: number };
  reviewRequests?: { nodes: { requestedReviewer: User | null }[] }; isDraft?: boolean; reviewDecision?: string;
  commits?: { nodes: { commit: { statusCheckRollup?: { state: string } } }[] }; additions?: number; deletions?: number;
};
export type Source = { repo: string; projects: Project[] };
export type Batch = Source & { items: Item[]; viewer: string; cursor?: string; error?: string };
export type Entry = Item & Source & { group: string; assigned: boolean; check: string };
export const defaults = { search: "", sort: "updatedAt", state: "OPEN", group: "", author: "", label: "", draft: "", review: "", check: "", project: "", source: "" };
export type View = typeof defaults;
export function entries(batches: Batch[]) {
  return batches.flatMap(({ repo, projects, viewer, items }) => items.map(item => ({
    ...item, repo, projects, assigned: item.assignees.nodes.some(a => a.login === viewer), check: item.commits?.nodes[0]?.commit.statusCheckRollup?.state ?? "NONE",
    group: item.reviewRequests?.nodes.some(r => r.requestedReviewer?.login === viewer) ? "requested" :
      item.author?.login === viewer ? "authored" : item.assignees.nodes.some(a => a.login === viewer) ? "assigned" : "other",
  })));
}
export function filter(items: Entry[], view: View) {
  const terms = view.search.toLowerCase().match(/label:"[^"]+"|\S+/g) ?? [];
  const size = (a: Item) => (a.additions ?? 0) + (a.deletions ?? 0);
  return items.filter(i => (!view.source || i.repo === view.source) && (!view.group || i.group === view.group) && (!view.project || i.projects.some(p => String(p.id) === view.project))
    && (!view.author || i.author?.login === view.author) && (!view.label || i.labels.nodes.some(l => l.name === view.label))
    && (!view.review || (i.reviewDecision || "NONE") === view.review) && (!view.check || i.check === view.check)
    && (!view.draft || String(i.isDraft) === view.draft)
    && terms.every(term => term.startsWith("label:") ? i.labels.nodes.some(l => l.name.toLowerCase() === term.slice(6).replace(/^"|"$/g, "")) :
      [i.title, "#" + i.number, "@" + i.author?.login].some(value => value.toLowerCase().includes(term))))
    .sort((a,b) => {
      const updated = b.updatedAt.localeCompare(a.updatedAt);
      switch (view.sort) {
        case "ready": return readiness(a) - readiness(b) || updated;
        case "waiting": return waiting(a) - waiting(b) || updated;
        case "size": return size(b) - size(a) || updated;
        case "smallest": return size(a) - size(b) || updated;
        case "createdAt": return b.createdAt.localeCompare(a.createdAt);
        case "oldest": return a.createdAt.localeCompare(b.createdAt);
        default: return updated;
      }
    });
}

/** GitHub hides HTML comments, which templates are full of. Code keeps them. */
export function visible(body: string) {
  return body.replace(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)|<!--[\s\S]*?(?:-->|$)/g, (_, code?: string) => code ?? "").trim();
}

export async function parallel<T>(queue: T[], signal: AbortSignal, run: (value: T) => Promise<void>) {
  let index = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (!signal.aborted && index < queue.length) await run(queue[index++]);
  }));
}
export async function origins(projects: Project[], signal: AbortSignal) {
  const sources = new Map<string, Source>();
  await parallel(projects.filter(p => p.id > 0), signal, async project => {
    const repo = await post<string | null>("github/origin", { project: project.id, folder: project.folder }, signal);
    if (!repo) return;
    const key = repo.toLowerCase();
    const source = sources.get(key) ?? { repo, projects: [] as Project[] };
    source.projects.push(project);
    sources.set(key, source);
  });
  for (const source of sources.values()) source.projects.sort((a,b) => a.id - b.id);
  return [...sources.values()];
}

export function location({ repo, projects: [p] }: Source) {
  return { repo, project: p.id, folder: p.folder, chat: p.chat };
}
export async function load(source: Source, issues: boolean, state: string, signal: AbortSignal, previous?: Batch): Promise<Batch> {
  type Page = { viewer: User; repository: { items: { nodes: Item[]; pageInfo: { hasNextPage: boolean; endCursor: string } } } };
  const data = await post<Page>("github/list", { ...location(source), issues, state, cursor: previous?.cursor }, signal, 22000);
  const { nodes, pageInfo } = data.repository.items;
  const unique = new Map([...(previous?.items ?? []), ...nodes].map(i => [i.number, i]));
  return { ...source, viewer: data.viewer.login, items: [...unique.values()], cursor: pageInfo.hasNextPage ? pageInfo.endCursor : undefined };
}

export const sortKeys = ["ready", "waiting", "updatedAt", "createdAt", "oldest", "size", "smallest"];
export const issueSorts = sortKeys.slice(2, 5);
export function readiness(item: Entry) {
  if (item.state !== "OPEN" || item.isDraft || !["SUCCESS", "NONE"].includes(item.check) || item.reviewDecision === "CHANGES_REQUESTED") return 2;
  return item.reviewDecision === "REVIEW_REQUIRED" ? 1 : 0;
}

export const waiting = (item: Entry) => item.group === "requested" ? 0 : item.assigned ? 1 : 2;
export const filterCount = (view: View) => (Object.keys(defaults) as (keyof View)[])
  .filter(k => !["source", "sort", "search"].includes(k) && view[k] !== defaults[k]).length;

export type Saved = { name: string; view: View };
export function savedViews(raw: unknown, issues: boolean): Saved[] {
  if (!Array.isArray(raw)) return [];
  const choices: Partial<Record<keyof View, string[]>> = {
    sort: issues ? issueSorts : sortKeys,
    state: issues ? ["OPEN", "CLOSED", "ALL"] : ["OPEN", "CLOSED", "MERGED", "ALL"],
    group: ["", "authored", "assigned", "other", ...issues ? [] : ["requested"]],
    draft: issues ? [""] : ["", "true", "false"],
    check: issues ? [""] : ["", "SUCCESS", "NONE", "EXPECTED", "PENDING", "ERROR", "FAILURE"],
    review: issues ? [""] : ["", "APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED", "NONE"],
  };
  const result: Saved[] = [];
  for (const row of raw) {
    if (!row || typeof row.name !== "string" || !row.name.trim() || row.name.length > 256 || !row.view || typeof row.view !== "object") continue;
    const view = { ...defaults };
    const valid = (Object.keys(view) as (keyof View)[]).every(key => {
      const value = key === "source" && !Object.hasOwn(row.view, key) ? "" : row.view[key];
      if (typeof value !== "string" || value.length > 2048 || (choices[key] && !choices[key].includes(value))) return false;
      if (value && (key === "project" && !/^\d+$/.test(value) || key === "source" && !/^[\w.-]+\/[\w.-]+$/.test(value))) return false;
      view[key] = value;
      return true;
    });
    if (valid) result.push({ name: row.name.trim(), view });
  }
  return result;
}
