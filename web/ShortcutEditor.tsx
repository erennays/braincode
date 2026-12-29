import { useState } from "react";
import type { Command } from "./Palette";
import type { Language } from "./language";
import { fold } from "./settingsIndex";
import { bindings, combination, conditions, conflicts, displayKeys, original, replaceBindings, shortcutNames, type Binding } from "./shortcuts";

const copy = {
  en: { search: "Search actions or press keys", reset: "Reset", all: "Reset all", add: "Add", remove: "Remove", save: "Save", cancel: "Cancel",
    move: "Move here", conflict: "Already assigned to", press: "Press keys", invalid: "Use Ctrl, Command, Alt or a function key.",
    reserved: "The browser or system may keep these keys.", when: "When", jump: "Sidebar conversation", unavailable: "Unavailable",
    choices: ["Always", "Outside terminal", "Message box focused", "Not typing", "Terminal focused", "Side panel open"] },
  tr: { search: "İşlem ara veya tuşlara bas", reset: "Sıfırla", all: "Tümünü sıfırla", add: "Ekle", remove: "Kaldır", save: "Kaydet", cancel: "Vazgeç",
    move: "Buraya taşı", conflict: "Şu işlemde kullanılıyor", press: "Tuşlara bas", invalid: "Ctrl, Command, Alt veya bir işlev tuşu kullan.",
    reserved: "Tarayıcı veya sistem bu tuşları kullanabilir.", when: "Koşul", jump: "Kenar çubuğundaki sohbet", unavailable: "Kullanılamıyor",
    choices: ["Her zaman", "Terminal dışında", "Yazma kutusundayken", "Yazı yazmıyorken", "Terminaldeyken", "Yan panel açıkken"] },
};

export function ShortcutEditor({ language, commands }: { language: Language; commands: Command[] }) {
  const t = copy[language];
  const [rows, set] = useState(bindings);
  const [search, filter] = useState("");
  const [edit, record] = useState<{ draft: Binding; before?: Binding; invalid?: boolean }>();
  const names = new Map(Object.entries(shortcutNames[language]));
  names.delete("jump");
  for (const command of commands) if (!command.keys) names.set(command.id, command.name);
  for (let i = 1; i <= 9; i++) names.set("jump" + i, t.jump + " " + i + " · Desktop");
  for (const { id } of rows) if (!names.has(id)) names.set(id, t.unavailable + " · " + id);
  function apply(next: Binding[]) {
    replaceBindings(next);
    set(next);
    record(undefined);
  }
  const matches = [...names].filter(([id, label]) => {
    const words = [label, ...rows.filter(b => b.id === id).map(b => displayKeys(b.keys))];
    return words.some(word => fold(word).replace(/\s/g, "").includes(fold(search).replace(/\s|\+/g, "")));
  });
  const draft = edit?.draft;
  const clashes = draft ? rows.filter(b => b !== edit.before && conflicts(b, draft)) : [];
  return <div className="bindings" onKeyDown={e => {
    if (edit && e.key === "Escape") { e.preventDefault(); record(undefined); }
  }}>
    <div className="binding-tools"><input type="search" placeholder={t.search} aria-label={t.search} value={search}
      onChange={e => { filter(e.target.value); record(undefined); }} onKeyDown={e => {
        const keys = combination(e.nativeEvent);
        if (keys) { e.preventDefault(); filter(displayKeys(keys)); record(undefined); }
      }} /><button onClick={() => { if (confirm(t.all + "?")) apply(original); }}>{t.all}</button></div>
    <div className="set-group">
      {matches.map(([id, label]) => {
        const own = rows.filter(b => b.id === id);
        const defaults = original.filter(b => b.id === id);
        return <div className="set-row binding" key={id}>
          <span>{label}</span>
          <div className="binding-options">
            {own.map(b => <div key={b.keys + b.when}>
              <button aria-label={label + " · " + displayKeys(b.keys)} onClick={() => record({ before: b, draft: b })}>
                <small>{t.choices[conditions.indexOf(b.when)]}</small><kbd>{displayKeys(b.keys)}</kbd></button>
              <button title={t.remove} aria-label={t.remove + " · " + label + " · " + displayKeys(b.keys)}
                onClick={() => apply(rows.filter(row => row !== b))}>×</button>
            </div>)}
          </div>
          <button aria-label={t.add + " · " + label} onClick={() => record({ draft: { id, keys: "", when: "always" } })}>+ {t.add}</button>
          {JSON.stringify(defaults) !== JSON.stringify(own) && <button onClick={() => {
            const rest = rows.filter(b => b.id !== id);
            const lost = rest.filter(b => defaults.some(d => conflicts(b, d)));
            if (!lost.length || confirm(t.conflict + " · " + lost.map(b => names.get(b.id)).join(", ") + ". " + t.move + "?"))
              apply([...rest.filter(b => !lost.includes(b)), ...defaults]);
          }}>{t.reset}</button>}
          {draft?.id === id && <div className="binding-tools recording">
            <button autoFocus onKeyDown={e => {
              if (["Tab", "Escape", "Control", "Alt", "Meta", "Shift", "AltGraph"].includes(e.key)) return;
              e.preventDefault();
              const keys = combination(e.nativeEvent);
              record({ ...edit, draft: { ...draft, keys: keys ?? "" }, invalid: !keys });
            }}><kbd>{draft.keys ? displayKeys(draft.keys) : t.press}</kbd></button>
            <select aria-label={t.when} value={draft.when} onChange={e => record({ ...edit, draft: { ...draft, when: conditions[e.target.selectedIndex] } })}>
              {conditions.map((c,i) => <option key={c} value={c}>{t.choices[i]}</option>)}</select>
            <button className="primary" disabled={!draft.keys} onClick={() => apply([...rows.filter(b => b !== edit?.before && !clashes.includes(b)), draft])}>
              {clashes.length ? t.move : t.save}</button>
            <button onClick={() => record(undefined)}>{t.cancel}</button>
            {edit?.invalid && <small role="alert">{t.invalid}</small>}
            {/^(Mod (Shift )?[WTNRQLP]|Alt (Tab|F4)|F(5|11|12))$/.test(draft.keys) && <small role="status">{t.reserved}</small>}
            {!!clashes.length && <small role="alert">{t.conflict} · {clashes.map(b => names.get(b.id)).join(", ")}</small>}
          </div>}
        </div>;
      })}
    </div>
  </div>;
}
