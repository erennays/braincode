import { useState } from "react";
import type { Chat } from "./workspaceApi";

const key = "braincode.sidebar";
type Visibility = "show" | "hide";
type Preferences = {
  recent: boolean;
  hideEmpty: boolean;
  exceptions: Record<number, Visibility>;
};

function stored(): Preferences {
  const settings: Preferences = { recent: false, hideEmpty: false, exceptions: {} };
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}");
    settings.recent = value.recent === true;
    settings.hideEmpty = value.hideEmpty === true;
    for (const [id, choice] of Object.entries(value.exceptions ?? {})) {
      if (/^[1-9]\d*$/.test(id) && (choice === "show" || choice === "hide")) settings.exceptions[Number(id)] = choice;
    }
  } catch { /* Fall back to the default project list. */ }
  return settings;
}

export function byActivity(a: Chat, b: Chat) {
  return b.activity - a.activity || b.latest - a.latest || b.id - a.id;
}

export function visibleProject(id: number, populated: Set<number>, settings: Preferences) {
  if (populated.has(id)) return true;
  const choice = settings.exceptions[id];
  return choice ? choice === "show" : !settings.hideEmpty;
}

export function useSidebarSettings() {
  const [settings, set] = useState(stored);
  function change(patch: Partial<Preferences>) {
    const next = { ...settings, ...patch };
    set(next);
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch { /* Maintain the session preference when storage is unavailable. */ }
  }
  return { settings, change };
}
