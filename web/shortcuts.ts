import type { Language } from "./language";

/** Mod is Ctrl, or Command on macOS. The order is the order of the list in Settings. */
const combos = {
  palette: "Mod K", file: "Mod P", find: "Mod F", newChat: "Alt N", sidebar: "Mod B", panel: "Mod Alt B", terminal: "Mod J",
  maximize: "Alt M", previous: "Alt ArrowUp", next: "Alt ArrowDown", back: "Alt ArrowLeft", forward: "Alt ArrowRight",
  model: "Alt O", composer: "Alt L", settings: "Mod ,", shortcuts: "Mod /",
} as const;
export type Shortcut = keyof typeof combos;

export const shortcutNames: Record<Language, Record<Shortcut | "jump", string>> = {
  en: {
    palette: "Command palette", file: "Open a file by name", find: "Find in conversation", newChat: "New conversation",
    sidebar: "Sidebar", panel: "Side panel", terminal: "Terminal", maximize: "Maximize or restore the panel",
    previous: "Previous conversation", next: "Next conversation", back: "Back", forward: "Forward",
    model: "Choose a model", composer: "Go to the message box", settings: "Settings", shortcuts: "Shortcut list",
    jump: "Conversation 1 to 9 in the sidebar (desktop app)",
  },
  tr: {
    palette: "Komut paleti", file: "Adıyla dosya aç", find: "Sohbette bul", newChat: "Yeni sohbet",
    sidebar: "Kenar çubuğu", panel: "Yan panel", terminal: "Terminal", maximize: "Paneli büyüt / küçült",
    previous: "Önceki sohbet", next: "Sonraki sohbet", back: "Geri", forward: "İleri",
    model: "Model seç", composer: "Yazma kutusuna git", settings: "Ayarlar", shortcuts: "Kısayol listesi",
    jump: "Kenar çubuğundaki 1-9. sohbet (masaüstü uygulaması)",
  },
};
export const shortcutList = Object.keys(combos) as Shortcut[];

const mac = typeof navigator !== "undefined" && navigator.platform.startsWith("Mac");
const symbols: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Mod: mac ? "⌘" : "Ctrl", Alt: mac ? "⌥" : "Alt" };
export const keysOf = (name: Shortcut | "jump") => name === "jump" ? symbols.Mod + " 1–9"
  : combos[name].split(" ").map(key => symbols[key] ?? key).join(" ");
/** A tooltip such as "Terminal (Ctrl J)". */
export const withKeys = (label: string, name: Shortcut) => label + " (" + keysOf(name) + ")";

type Press = Pick<KeyboardEvent, "key" | "code" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">
  & { getModifierState?: (key: "AltGraph") => boolean };

/** Returns a number for Mod 1 to Mod 9. */
export function shortcutOf(event: Press, apple = mac): Shortcut | number | undefined {
  const mod = apple ? event.metaKey : event.ctrlKey;
  // AltGr types characters, and Windows reports it as Ctrl+Alt.
  if ((apple ? event.ctrlKey : event.metaKey) || (!mod && !event.altKey) || event.getModifierState?.("AltGraph")) return;
  const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
  // Some layouts need Shift to type a slash, and Option changes the letter on macOS.
  const key = /^[a-z]$/i.test(event.key) ? event.key.toUpperCase() : /^[,/]$/.test(event.key) ? event.key
    : event.altKey && /^Key[A-Z]$/.test(event.code) ? event.code.slice(3) : event.key;
  if (event.shiftKey && !/^[,/]$/.test(key)) return;
  const pressed = [mod && "Mod", event.altKey && "Alt", key].filter(Boolean).join(" ");
  return shortcutList.find(name => combos[name] === pressed) ?? (digit && mod && !event.altKey ? Number(digit) : undefined);
}
