import type { Selection } from "./workspaceApi";

export type Trail = { items: Selection[]; at: number };

/** Records a visited page. A nonzero step replays an existing entry instead of adding one. */
export function visit(trail: Trail, { project, chat }: Selection, step = 0): Trail {
  const at = trail.at + step;
  const current = trail.items[at];
  if (current?.project === project && current.chat === chat) return { ...trail, at };
  const items = step ? trail.items.map((item, i) => i === at ? { project, chat } : item) : [...trail.items.slice(0, at + 1), { project, chat }].slice(-50);
  return { items, at: step ? at : items.length - 1 };
}
