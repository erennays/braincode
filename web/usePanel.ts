import { useState } from "react";
import { readDevice, writeDevice } from "./device";
import { closed, closeTab, openTab, parsePanels, prunePanels, type Tab, type View } from "./panels";

/** Panel tabs of one conversation, or of a project page when no conversation is open. */
export function usePanel(key: string | undefined) {
  const [views, set] = useState(() => parsePanels(readDevice("panels")));
  const [maximized, maximize] = useState(false);
  // Only a deliberate opening may move focus into the surface list.
  const [asked, ask] = useState(false);
  const view = key && views[key] || closed;
  function store(next: Record<string, View>) {
    set(next);
    writeDevice("panels", next);
  }
  function save(next: View, focus = false) {
    if (!key) return;
    const all = { ...views, [key]: next };
    if (!next.open && !next.tabs.length) delete all[key];
    store(all);
    ask(focus);
    if (!next.open) maximize(false);
  }
  return {
    ...view, asked, maximized: maximized && view.open, maximize,
    toggle: () => save({ ...view, open: !view.open }, !view.open),
    show: (tab: Tab) => save(openTab(view, tab)),
    close: (tab: Tab) => save(closeTab(view, tab), true),
    hide: () => save({ ...view, open: false }),
    /** Gives a surface back to the place it used before, without leaving an empty panel. */
    release: (tab: Tab) => {
      const next = closeTab(view, tab);
      save({ ...next, open: next.open && next.tabs.length > 0 });
    },
    prune: (chats: Set<number>, projects: Set<number>) => {
      const kept = prunePanels(views, chats, projects);
      if (JSON.stringify(kept) !== JSON.stringify(views)) store(kept);
    },
  };
}
