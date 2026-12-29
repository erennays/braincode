import { useLayoutEffect, useState } from "react";

const key = "braincode.appearance";
export const defaults = {
  mode: "dark", light: "paper", dark: "black", clock: "auto", font: "system",
  wrap: false, compact: false, reduce: false,
};
type Appearance = typeof defaults;

export function parseAppearance(raw: string | null): Appearance {
  try {
    const value = JSON.parse(raw ?? "null");
    if (!value) return defaults;
    return {
      mode: value.mode === "light" || value.mode === "system" ? value.mode : defaults.mode,
      light: value.light === "linen" ? "linen" : defaults.light,
      dark: value.dark === "slate" || value.dark === "charcoal" ? value.dark : defaults.dark,
      clock: value.clock === "12" || value.clock === "24" ? value.clock : defaults.clock,
      font: value.font === "mono" ? "mono" : defaults.font,
      wrap: value.wrap === true, compact: value.compact === true, reduce: value.reduce === true,
    };
  } catch { return defaults; }
}

export function useAppearance() {
  const [settings, set] = useState(() => {
    try { return parseAppearance(localStorage.getItem(key)); }
    catch { return defaults; }
  });
  useLayoutEffect(() => {
    const media = matchMedia("(prefers-color-scheme: light)");
    const apply = () => {
      const light = settings.mode === "system" ? media.matches : settings.mode === "light";
      const root = document.documentElement;
      root.dataset.theme = light ? settings.light : settings.dark;
      root.dataset.font = settings.font;
      for (const name of ["compact", "reduce", "wrap"] as const) {
        root.toggleAttribute("data-" + name, settings[name]);
      }
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content",
        getComputedStyle(root).getPropertyValue("--canvas").trim());
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [settings]);
  function change(patch: Partial<Appearance>) {
    const next = { ...settings, ...patch };
    set(next);
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch { /* Keep the selection in memory if storage is unavailable. */ }
  }
  return { settings, change };
}
