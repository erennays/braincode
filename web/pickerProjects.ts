import type { Language } from "./language";
import { fold } from "./settingsIndex";
import { standalone } from "./standalone";
import type { Project } from "./workspaceApi";

export function pickerProjects(projects: Project[], current: number | undefined, query: string, language: Language) {
  const active = projects.filter(p => !p.archived && p.id !== standalone);
  const empty = { id: standalone, name: language === "tr" ? "Proje yok" : "No project", folder: "", pinned: false };
  const words = fold(query).trim().split(/\s+/);
  return [...active.filter(p => p.id === current), empty,
    ...active.filter(p => p.id !== current).sort((a, b) => Number(b.pinned) - Number(a.pinned))]
    .filter(p => words.every(word => fold(p.name + " " + p.folder).includes(word)));
}

export function retainedFilter(only: number | undefined, projects: Project[], destination: number | null) {
  if (destination !== null && destination !== only) return undefined;
  return projects.find(p => !p.archived && p.id === only)?.id;
}
