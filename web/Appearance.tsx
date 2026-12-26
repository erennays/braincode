import { useLayoutEffect, useState } from "react";
import type { Language } from "./language";

const key = "braincode.appearance";
const defaults = {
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

const copy = {
  en: {
    mode: "Mode", light: "Light", dark: "Dark", system: "System", paper: "Paper", linen: "Linen",
    black: "Black", charcoal: "Charcoal", slate: "Slate", font: "Message font", mono: "Monospace", clock: "Time format",
    auto: "Automatic", wrap: "Wrap long lines in files", compact: "Compact sidebar", reduce: "Reduce motion",
    reset: "Restore defaults", local: "Changes apply to this device.",
  },
  tr: {
    mode: "Mod", light: "Açık", dark: "Koyu", system: "Sistem", paper: "Kâğıt", linen: "Keten",
    black: "Siyah", charcoal: "Kömür", slate: "Arduvaz", font: "Mesaj yazı tipi", mono: "Eş aralıklı", clock: "Saat biçimi",
    auto: "Otomatik", wrap: "Uzun kod satırlarını böl", compact: "Kenar çubuğunu sıklaştır", reduce: "Hareketi azalt",
    reset: "Varsayılanlara dön", local: "Değişiklikler bu cihazda geçerli.",
  },
};

export function AppearanceForm({ language, settings, change }: ReturnType<typeof useAppearance> & { language: Language }) {
  const t = copy[language];
  const fields = {
    mode: { dark: t.dark, light: t.light, system: t.system },
    dark: { black: t.black, charcoal: t.charcoal, slate: t.slate },
    light: { paper: t.paper, linen: t.linen },
    font: { system: t.system, mono: t.mono },
    clock: { auto: t.auto, "12": language === "tr" ? "12 saat" : "12 hours", "24": language === "tr" ? "24 saat" : "24 hours" },
  };
  return <div className="appearance-form">
    {(Object.keys(fields) as (keyof typeof fields)[]).map(name =>
      <label key={name}>{t[name]}
        <select name={name} value={settings[name]} onChange={event => change({ [name]: event.target.value })}>
          {Object.entries(fields[name]).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>)}
    {(["wrap", "compact", "reduce"] as const).map(name =>
      <label key={name}>{t[name]}
        <input name={name} type="checkbox" checked={settings[name]} onChange={event => change({ [name]: event.target.checked })} />
      </label>)}
    <div className="row"><small>{t.local}</small><button onClick={() => change(defaults)}>{t.reset}</button></div>
  </div>;
}
