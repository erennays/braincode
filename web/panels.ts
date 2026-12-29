export const surfaces = ["terminal", "files", "changes", "pull", "brain", "agents", "side"] as const;
export type Surface = typeof surfaces[number];
/** A surface name, or "side:" and the conversation shown beside the current one. */
export type Tab = string;
export type View = { tabs: Tab[]; active?: Tab; open: boolean };

export const closed: View = { tabs: [], open: false };

export function surfaceOf(tab: Tab) {
  return tab.split(":")[0] as Surface;
}

export function sideChat(tab?: Tab) {
  const id = tab?.match(/^side:([1-9]\d*)$/)?.[1];
  return id ? Number(id) : undefined;
}

function valid(tab: unknown): tab is Tab {
  return typeof tab === "string" && (tab !== "side" && surfaces.some(name => name === tab) || sideChat(tab) !== undefined);
}

export function parsePanels(value: unknown): Record<string, View> {
  const views: Record<string, View> = {};
  if (!value || typeof value !== "object") return views;
  for (const [key, view] of Object.entries(value)) {
    if (!/^(p[1-9]\d*|[1-9]\d*)$/.test(key) || !Array.isArray(view?.tabs)) continue;
    const tabs = [...new Set<Tab>(view.tabs.filter(valid))];
    if (!tabs.length && view.open !== true) continue;
    views[key] = { tabs, active: tabs.includes(view.active) ? view.active : tabs[0], open: view.open === true };
  }
  return views;
}

/** Every surface has one tab. A second side conversation replaces the first. */
export function openTab(view: View, tab: Tab): View {
  const old = view.tabs.findIndex(item => surfaceOf(item) === surfaceOf(tab));
  const tabs = old < 0 ? [...view.tabs, tab] : view.tabs.map((item, i) => i === old ? tab : item);
  return { tabs, active: tab, open: true };
}

export function closeTab(view: View, tab: Tab): View {
  const index = view.tabs.indexOf(tab);
  if (index < 0) return view;
  const tabs = view.tabs.filter(item => item !== tab);
  return { ...view, tabs, active: view.active === tab ? tabs[Math.min(index, tabs.length - 1)] : view.active };
}

/** Deleted conversations and projects leave nothing behind on this device. */
export function prunePanels(views: Record<string, View>, chats: Set<number>, projects: Set<number>) {
  const kept: Record<string, View> = {};
  for (const [key, view] of Object.entries(views)) {
    if (key.startsWith("p") ? !projects.has(Number(key.slice(1))) : !chats.has(Number(key))) continue;
    const gone = view.tabs.filter(tab => { const id = sideChat(tab); return id !== undefined && !chats.has(id); });
    kept[key] = gone.reduce(closeTab, view);
  }
  return kept;
}
