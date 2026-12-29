import { useMemo, useState } from "react";
import type { Snapshot } from "./workspaceApi";

export const standalone = -1;

export function useWorkspaceState(name: string) {
  const [raw, update] = useState<Snapshot>();
  const state = useMemo(() => raw && {
    ...raw, projects: raw.projects.map(p => p.id === standalone ? { ...p, name } : p),
  }, [raw, name]);
  return [state, update] as const;
}

export function stillOpen(view: Snapshot, data: Snapshot) {
  return data.chats.some(c => c.id === view.chat && c.project === view.project && !c.archived)
    && data.projects.some(p => p.id === view.project && !p.archived);
}

export function shareMetadata(view: Snapshot | undefined, data: Snapshot) {
  if (!view || view.revision > data.revision) return view;
  return { ...view, revision: data.revision, chats: data.chats, projects: data.projects };
}
