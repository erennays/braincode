import { useState } from "react";
import { defaults, type useAppearance } from "./Appearance";
import type { Language } from "./language";
import { settings } from "./settingsIndex";
import { builtins, fields, hex, importTheme, repair, type Custom, type Theme } from "./themes";

const copy = {
  en: { edit: "Edit", duplicate: "Duplicate", remove: "Delete", save: "Save", cancel: "Cancel", name: "Theme name",
    fix: "Fix contrast", warning: "Text contrast is below 4.5:1.", create: "New theme", transfer: "Import / export",
    load: "Import", download: "Download JSON", error: "Use a theme name (1–40 characters) and eight #RRGGBB colors. Maximum 2 KB.",
    sample: "Preview", labels: ["Background", "Sidebar", "Panel", "Text", "Muted text", "Accent", "Lines", "Error"] },
  tr: { edit: "Düzenle", duplicate: "Çoğalt", remove: "Sil", save: "Kaydet", cancel: "Vazgeç", name: "Tema adı",
    fix: "Kontrastı düzelt", warning: "Metin kontrastı 4,5:1 altında.", create: "Yeni tema", transfer: "İçe / dışa aktar",
    load: "İçe aktar", download: "JSON indir", error: "Tema adı (1–40 karakter) ve sekiz #RRGGBB rengi kullan. En fazla 2 KB.",
    sample: "Önizleme", labels: ["Arka plan", "Kenar çubuğu", "Panel", "Metin", "İkincil metin", "Vurgu", "Çizgiler", "Hata"] },
};
const turkish: Record<string, string> = { black: "Siyah", charcoal: "Kömür", slate: "Arduvaz", paper: "Kâğıt", linen: "Keten",
  cove: "Ay Koyu", plum: "Erik Moru", mist: "Liman Sisi" };
const serialize = ({ name, mode, colors }: Theme) => JSON.stringify({ name, mode, colors }, null, 2);

export function ThemeEditor({ language, appearance }: { language: Language; appearance: ReturnType<typeof useAppearance> }) {
  const t = copy[language];
  const { settings: prefs, change } = appearance;
  const [draft, set] = useState<Theme & { id?: string }>();
  const [json, show] = useState<string>();
  const [failed, fail] = useState(false);
  const [invalid, flag] = useState<Partial<Theme["colors"]>>({});
  const themes = [...builtins, ...prefs.themes];
  const title = (item: Custom) => language === "tr" ? turkish[item.id] ?? item.name : item.name;
  function start(item?: Theme) {
    set(item);
    flag({});
    fail(false);
    show(undefined);
  }
  function load(text: string) {
    const item = importTheme(text);
    if (item) start(item);
    else fail(true);
  }
  function save(item: Theme & { id?: string }) {
    const valid = importTheme(serialize(item));
    if (!valid) return fail(true);
    const id = item.id ?? "custom-" + crypto.randomUUID();
    const themes = [...prefs.themes.filter(t => t.id !== id), { ...valid, id }];
    change({ themes, [valid.mode]: id });
    start();
  }
  if (draft) {
    const c = draft.colors;
    const fixed = repair(c);
    return <div className="set-row theme-editor" data-draft="true">
      <input autoFocus maxLength={40} aria-label={t.name} placeholder={t.name} value={draft.name} onChange={e => set({ ...draft, name: e.target.value })} />
      <div className="theme-preview" style={{ background: c.canvas, color: c.ink, borderColor: c.line }}>
        <span style={{ background: c.rail, color: c.accent }}>BrainCode</span>
        <b>{draft.name || t.sample}</b><span style={{ background: c.panel, color: c.muted }}>{t.sample}</span>
      </div>
      <div className="theme-fields">{fields.map((key, i) => <div key={key}>
        <label htmlFor={"text-" + key}>{t.labels[i]}</label>
        {(["color", "text"] as const).map(type => <input key={type} type={type} id={type + "-" + key} aria-label={t.labels[i]}
          maxLength={7} value={type === "color" ? c[key] : invalid[key] ?? c[key]} aria-invalid={type === "text" && invalid[key] !== undefined}
          onChange={e => {
            const value = e.target.value;
            flag({ ...invalid, [key]: hex.test(value) ? undefined : value });
            if (hex.test(value)) set({ ...draft, colors: { ...c, [key]: value } });
          }} />)}
      </div>)}</div>
      {fields.some(k => fixed[k] !== c[k]) && <div role="status">{t.warning} <button className="secondary"
        onClick={() => { flag({}); set({ ...draft, colors: fixed }); }}>{t.fix}</button></div>}
      {failed && <small role="alert">{t.error}</small>}
      <div className="theme-actions"><button className="primary" disabled={!draft.name.trim() || Object.values(invalid).some(v => v !== undefined)}
        onClick={() => save(draft)}>{t.save}</button><button onClick={() => start()}>{t.cancel}</button></div>
    </div>;
  }
  return <>{(["dark", "light"] as const).map(mode => {
    const active = themes.find(item => item.id === prefs[mode])!;
    const custom = prefs.themes.includes(active);
    return <div className="set-row theme-choice" id={"set-" + mode} key={mode}>
      <b>{settings[mode].name[language]}</b>
      <div className="theme-grid">{themes.filter(item => item.mode === mode).map(item =>
        <button key={item.id} aria-pressed={active === item} onClick={() => { show(undefined); change({ [mode]: item.id }); }}>
          <span style={{ background: item.colors.canvas, color: item.colors.ink, borderColor: item.colors.line }}>
            <i style={{ background: item.colors.rail }} /><i style={{ background: item.colors.accent }} />Aa</span>{title(item)}
        </button>)}</div>
      <div className="theme-actions">
        <button onClick={() => start({ mode, name: "", colors: active.colors })}>{t.create}</button>
        {custom && <button onClick={() => start(active)}>{t.edit}</button>}
        <button onClick={() => start({ mode, name: title(active).slice(0, 36) + " (2)", colors: active.colors })}>{t.duplicate}</button>
        <button onClick={() => { fail(false); show(serialize(active)); }}>{t.transfer}</button>
        {custom && <button onClick={() => {
          if (confirm(t.remove + " · " + active.name + "?")) {
            change({ [mode]: defaults[mode], themes: prefs.themes.filter(t => t !== active) });
            show(undefined);
          }
        }}>{t.remove}</button>}
      </div>
    </div>;
  })}
  {json !== undefined && <div className="set-row theme-editor">
    <textarea autoFocus aria-label="JSON" rows={6} value={json} onFocus={e => e.target.select()} onChange={e => { show(e.target.value.slice(0, 2049)); fail(e.target.value.length > 2048); }} />
    <input type="file" aria-label={t.load} accept=".json,application/json" onChange={async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (file.size > 2048) return fail(true);
      try { load(await file.text()); } catch { fail(true); }
    }} />
    {failed && <small role="alert">{t.error}</small>}
    <div className="theme-actions">
      <button className="primary" onClick={() => load(json)}>{t.load}</button>
      <button disabled={!importTheme(json)} onClick={() => {
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([serialize(importTheme(json)!)], { type: "application/json" }));
        link.download = "braincode-theme.json";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href));
      }}>{t.download}</button>
      <button onClick={() => show(undefined)}>{t.cancel}</button>
    </div>
  </div>}</>;
}
