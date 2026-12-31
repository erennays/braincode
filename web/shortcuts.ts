import { readDevice, writeDevice } from "./device";
import type { Language } from "./language";

/** Mod is Ctrl, or Command on macOS. The order is the order of the list in Settings. */
const combos = {
  save: "Mod S", editor: "Mod O", palette: "Mod K", file: "Mod P", find: "Mod F", newChat: "Alt N", standalone: "Mod Alt N", sidebar: "Mod B", panel: "Mod Alt B", terminal: "Mod J",
  maximize: "Alt M", previous: "Alt ArrowUp", next: "Alt ArrowDown", back: "Alt ArrowLeft", forward: "Alt ArrowRight",
  model: "Alt O", composer: "Alt L", settings: "Mod ,", shortcuts: "Mod /",
} as const;
export type Shortcut = keyof typeof combos;

export const shortcutNames: Record<Language, Record<Shortcut | "jump", string>> = {
  en: {
    editor: "Open in editor", save: "Save file or note",
    palette: "Command palette", file: "Open a file by name", find: "Find in conversation", newChat: "New conversation", standalone: "New conversation without a project",
    sidebar: "Sidebar", panel: "Side panel", terminal: "Terminal", maximize: "Maximize or restore the panel",
    previous: "Previous conversation", next: "Next conversation", back: "Back", forward: "Forward",
    model: "Choose a model", composer: "Go to the message box", settings: "Settings", shortcuts: "Shortcut list",
    jump: "Conversation 1 to 9 in the sidebar (desktop app)",
  },
  tr: {
    editor: "Editörde aç", save: "Dosyayı veya notu kaydet",
    palette: "Komut paleti", file: "Adıyla dosya aç", find: "Sohbette bul", newChat: "Yeni sohbet", standalone: "Projesiz yeni sohbet",
    sidebar: "Kenar çubuğu", panel: "Yan panel", terminal: "Terminal", maximize: "Paneli büyüt / küçült",
    previous: "Önceki sohbet", next: "Sonraki sohbet", back: "Geri", forward: "İleri",
    model: "Model seç", composer: "Yazma kutusuna git", settings: "Ayarlar", shortcuts: "Kısayol listesi",
    jump: "Kenar çubuğundaki 1-9. sohbet (masaüstü uygulaması)",
  },
};
export const conditions = ["always", "outside", "composer", "idle", "terminal", "panel"] as const;
export type Binding = { id: string; keys: string; when: typeof conditions[number] };
export const original: Binding[] = [
  ...Object.entries(combos).map(([id, keys]): Binding => ({ id, keys, when: id === "editor" ? "idle" : ["terminal", "panel"].includes(id) ? "always" : "outside" })),
  ...Array.from({ length: 9 }, (_, i): Binding => ({ id: "jump" + (i + 1), keys: "Mod " + (i + 1), when: "outside" })),
];

const mac = typeof navigator !== "undefined" && navigator.platform.startsWith("Mac");
const symbols: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Mod: mac ? "⌘" : "Ctrl", Alt: mac ? "⌥" : "Alt" };
export const displayKeys = (keys: string) => keys.split(" ").map(key => symbols[key] ?? key).join(" ");
export const keysOf = (name: string) => bindings.filter(b => b.id === name).map(b => displayKeys(b.keys)).join(" · ");
export const withKeys = (label: string, name: string) => keysOf(name) ? label + " (" + keysOf(name) + ")" : label;

type Press = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">
  & { getModifierState?: (key: "AltGraph") => boolean; target?: EventTarget | null; isComposing?: boolean };
const valid = /^(?:(?:Mod (?:Alt )?|Alt )(?:Shift )?(?:[^\s\p{C}\p{Ll}]|Space|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|Delete|Insert|Backspace|Enter|Tab)|(?:Mod )?(?:Alt )?(?:Shift )?F(?:[1-9]|1\d|2[0-4]))$/u;

export function combination(event: Press, apple = mac) {
  const mod = apple ? event.metaKey : event.ctrlKey;
  if (event.isComposing || (apple ? event.ctrlKey : event.metaKey) || event.getModifierState?.("AltGraph")) return;
  const key = event.key === " " ? "Space" : apple && event.altKey && /^Key[A-Z]$/.test(event.code)
    ? event.code.slice(3) : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  const keys = [mod && "Mod", event.altKey && "Alt", event.shiftKey && !/^[,/]$/.test(key) && "Shift", key].filter(Boolean).join(" ");
  return valid.test(keys) ? keys : undefined;
}

type Context = { composer: boolean; terminal: boolean; typing: boolean; panel: boolean };
export function applies(when: Binding["when"], c: Context) {
  return when === "always" || (when === "outside" ? !c.terminal : when === "idle" ? !c.typing : c[when]);
}

export function conflicts(a: Binding, b: Binding) {
  if (a.keys !== b.keys) return false;
  const pair = [a.when, b.when];
  return !(pair.includes("terminal") && pair.some(w => w === "composer" || w === "idle" || w === "outside")
    || pair.includes("idle") && pair.includes("composer"));
}

export function parseBindings(value: unknown): Binding[] {
  if (!value || typeof value !== "object" || !("version" in value) || (value.version !== 1 && value.version !== 2 && value.version !== 3) || !("rows" in value)) return original;
  const rows = value.rows;
  const validRows = Array.isArray(rows) && rows.length <= 1024 && rows.every((b, index) =>
    b && typeof b.id === "string" && /^[a-zA-Z][a-zA-Z0-9_-]{0,127}$/.test(b.id) && conditions.includes(b.when)
    && typeof b.keys === "string" && valid.test(b.keys) && !rows.slice(0, index).some(other => conflicts(b, other)));
  if (!validRows) return original;
  const additions = original.filter(b => (b.id === "editor" && value.version === 1 || b.id === "standalone" && value.version !== 3)
    && !rows.some(row => row.id === b.id || conflicts(row, b)));
  return [...rows, ...additions];
}
export let bindings = parseBindings(readDevice("shortcuts"));
export function replaceBindings(rows: Binding[]) {
  bindings = rows;
  writeDevice("shortcuts", { version: 3, rows });
}

export function shortcutOf(event: Press, apple = mac): string | number | undefined {
  const keys = combination(event, apple);
  if (!keys) return;
  const target = typeof Element !== "undefined" && event.target instanceof Element ? event.target : null;
  const terminal = !!target?.closest(".terminal-view");
  const context = { terminal, composer: !!target?.closest(".composer textarea"),
    typing: terminal || !!target?.closest("input, textarea, select, [contenteditable=true]"),
    panel: typeof document !== "undefined" && !!document.querySelector(".side-panel:not([hidden])") };
  const id = bindings.find(b => b.keys === keys && applies(b.when, context))?.id;
  return id && /^jump[1-9]$/.test(id) ? Number(id.slice(-1)) : id;
}

// SQLite can reuse deleted action IDs. Invalidate old bindings without storing shell commands.
export function actionKey(project: number, action: { id: number; command: string }) {
  let hash = 0;
  for (const char of action.command) hash = Math.imul(31, hash) + char.codePointAt(0)! | 0;
  return ["action", project, action.id, hash].join("-");
}
