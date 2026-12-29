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
export type Entry = Item & Source & { group: string; check: string };
export const defaults = { search: "", sort: "updatedAt", state: "OPEN", group: "", author: "", label: "", draft: "", review: "", check: "", project: "" };
export type View = typeof defaults;
export function entries(batches: Batch[]) {
  return batches.flatMap(({ repo, projects, viewer, items }) => items.map(item => ({
    ...item, repo, projects, check: item.commits?.nodes[0]?.commit.statusCheckRollup?.state ?? "NONE",
    group: item.reviewRequests?.nodes.some(r => r.requestedReviewer?.login === viewer) ? "requested" :
      item.author?.login === viewer ? "authored" : item.assignees.nodes.some(a => a.login === viewer) ? "assigned" : "other",
  })));
}
export function filter(items: Entry[], view: View) {
  const terms = view.search.toLowerCase().match(/label:"[^"]+"|\S+/g) ?? [];
  const size = (a: Item) => (a.additions ?? 0) + (a.deletions ?? 0);
  return items.filter(i => (!view.group || i.group === view.group) && (!view.project || i.projects.some(p => String(p.id) === view.project))
    && (!view.author || i.author?.login === view.author) && (!view.label || i.labels.nodes.some(l => l.name === view.label))
    && (!view.review || (i.reviewDecision || "NONE") === view.review) && (!view.check || i.check === view.check)
    && (!view.draft || String(i.isDraft) === view.draft)
    && terms.every(term => term.startsWith("label:") ? i.labels.nodes.some(l => l.name.toLowerCase() === term.slice(6).replace(/^"|"$/g, "")) :
      [i.title, "#" + i.number, "@" + i.author?.login].some(value => value.toLowerCase().includes(term))))
    .sort((a,b) => view.sort === "size" ? size(b) - size(a) : view.sort === "createdAt" ?
      b.createdAt.localeCompare(a.createdAt) : b.updatedAt.localeCompare(a.updatedAt));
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
