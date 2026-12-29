import { useLayoutEffect, useState } from "react";

import { builtins, derive, savedThemes, type Custom } from "./themes";

const key = "braincode.appearance";
export const defaults = {
  themes: [] as Custom[], mode: "dark", light: "paper", dark: "black", clock: "auto", font: "system", size: "14", measure: "normal", follow: "steer",
  wrap: false, compact: false, reduce: false, alerts: true, titles: false,
};
type Appearance = typeof defaults;

export function parseAppearance(raw: string | null): Appearance {
  try {
    const value = JSON.parse(raw ?? "null");
    if (!value) return defaults;
    const themes = savedThemes(value.themes);
    const choice = (mode: "light" | "dark") => [...builtins, ...themes].find(t => t.mode === mode && t.id === value[mode])?.id ?? defaults[mode];
    return {
      mode: value.mode === "light" || value.mode === "system" ? value.mode : defaults.mode,
      themes, light: choice("light"), dark: choice("dark"),
      clock: value.clock === "12" || value.clock === "24" ? value.clock : defaults.clock,
      font: value.font === "mono" ? "mono" : defaults.font,
      size: ["13", "15", "16", "18"].includes(value.size) ? value.size : defaults.size,
      measure: value.measure === "wide" || value.measure === "full" ? value.measure : defaults.measure,
      follow: value.follow === "queue" ? "queue" : defaults.follow,
      wrap: value.wrap === true, compact: value.compact === true, reduce: value.reduce === true,
      alerts: value.alerts !== false, titles: value.titles === true,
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
      root.dataset.scheme = light ? "light" : "dark";
      const theme = [...settings.themes, ...builtins].find(t => t.id === root.dataset.theme);
      const custom = theme && !["black", "charcoal", "slate", "linen", "paper"].includes(theme.id);
      root.toggleAttribute("data-palette", !!custom);
      for (const [key, value] of Object.entries(derive((theme ?? builtins[0]).colors))) {
        if (custom) root.style.setProperty("--" + key, value);
        else root.style.removeProperty("--" + key);
      }
      root.dataset.font = settings.font;
      root.dataset.measure = settings.measure;
      root.style.setProperty("--text", settings.size + "px");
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
