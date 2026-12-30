import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { providerNames } from "./agents";
import type { Language } from "./language";
import { post, type Command, type Project, type Provider } from "./workspaceApi";
import { reveal } from "./Steps";
import "./slash.css";
import { Icon } from "./Icon";
import { Collection } from "./Collection";

const copy = {
  en: { title: "Commands and skills", local: "Local", skill: "Skill", skills: "Project skills", all: "Shared",
    model: "Choose an agent or model", plan: "Enable read-only planning", chat: "Leave planning and stay read-only",
    loading: "Loading skills…", empty: "No matching entries", failed: "Could not load skills", refresh: "Refresh",
    everywhere: "Everywhere", here: "In this project", on: "On", off: "Off", inherit: "Default",
    reset: "Reset this project", saveFailed: "Could not save. Refresh to check the saved settings.",
    timing: "Default follows Everywhere.",
    effect: "Codex won’t be offered disabled skills, including personal copies with the same folder name. System skills stay available. Claude starts without its own skills. Agents receive enabled skills on their first regular turn. Copilot and Antigravity may still find skills. Any agent can still read the files.",
    search: "Search skills", connect: "Connect an agent to see its commands." },
  tr: { title: "Komutlar ve skill’ler", local: "Yerel", skill: "Skill", skills: "Proje skill’leri", all: "Ortak",
    model: "Ajan veya model seç", plan: "Salt okunur planlamayı aç", chat: "Planlamadan çık, salt okunur kal",
    loading: "Skill’ler yükleniyor…", empty: "Eşleşme yok", failed: "Skill’ler yüklenemedi", refresh: "Yenile",
    everywhere: "Her yerde", here: "Bu projede", on: "Açık", off: "Kapalı", inherit: "Varsayılan",
    reset: "Bu projeyi sıfırla", saveFailed: "Kaydedilemedi. Kayıtlı ayarları kontrol etmek için yenile.",
    timing: "Varsayılan, Her yerde ayarını izler.",
    effect: "Kapalı skill’ler ve aynı klasör adını taşıyan kişisel kopyalar Codex’e sunulmaz. Sistem skill’leri açık kalır. Claude kendi skill’leri olmadan başlar. Ajanlar açık Skill’lerin listesini ilk normal mesajla alır. Copilot ve Antigravity skill’leri yine de bulabilir. Her ajan dosyaları hâlâ okuyabilir.",
    search: "Skill ara", connect: "Komutlarını görmek için bir ajan bağla." },
};
type Skill = Command & { shared?: boolean; display?: string; path: string; provider: Provider | null; everywhere: boolean; project: boolean | null; enabled: boolean };
type Inventory = { items: Skill[]; hasOverrides: boolean };
export type SkillAction = { type: "reset" } | { type: "everywhere"; name: string; enabled: boolean }
  | { type: "project"; name: string; value: string };
type Entry = Command & { kind: "local" | "skill" | "command"; shared?: boolean; path?: string };

function useSkills(project: number, folder: string, open: boolean, chat?: number) {
  const [inventory, set] = useState<Inventory | null>();
  const [version, refresh] = useState(0);
  useEffect(() => {
    set(undefined);
    if (!open) return;
    const controller = new AbortController();
    post<Inventory>("skills", { project, folder, chat }, controller.signal).then(data => {
      if (!controller.signal.aborted) set(data);
    }).catch(() => { if (!controller.signal.aborted) set(null); });
    return () => controller.abort();
  }, [project, folder, open, version, chat]);
  return { inventory, set, retry: () => refresh(v => v + 1) };
}

function matches(item: Command, query: string) {
  return (item.name + " " + item.description).toLowerCase().includes(query.trim().toLowerCase());
}

export function SkillInventory({ project, language }: { project: Project; language: Language }) {
  const t = copy[language];
  const [query, search] = useState("");
  const [saving, busy] = useState(false);
  const [failed, failure] = useState<string | null>(null);
  const { inventory, set, retry } = useSkills(project.id, project.folder, true, project.chat);
  const groups = new Map<string, Skill[]>();
  for (const item of inventory?.items ?? []) {
    const group = groups.get(item.name);
    if (group) group.push(item);
    else groups.set(item.name, [item]);
  }
  const searchable = (inventory?.items.length ?? 0) >= 5;
  const shown = [...groups.values()].filter(group => !searchable || group.some(item => matches(item, query)));
  async function save(action: SkillAction) {
    busy(true);
    failure(null);
    try {
      set(await post<Inventory>("skills", { project: project.id, folder: project.folder, chat: project.chat, action }));
    } catch {
      failure(action.type === "reset" ? "" : action.name);
    } finally {
      busy(false);
    }
  }
  return <div className="skill-inventory">
    <Collection language={language} refresh={retry} />
    <h4>{project.name}</h4>
    <p>{language === "tr" ? "Menü hemen güncellenir, ajanlar değişiklikleri yeniden bağlanınca kullanır." : "The menu updates immediately and agents pick up changes on reconnect."}</p>
    <details><summary>{language === "tr" ? "Ajanlar Skill’leri nasıl kullanır?" : "How do agents use skills?"}</summary>
      <p>{t.timing} {t.effect}</p></details>
    <button type="button" disabled={saving} onClick={() => { failure(null); retry(); }}>{t.refresh}</button>
    {inventory?.hasOverrides && <button type="button" disabled={saving} onClick={() => save({ type: "reset" })}>{t.reset}</button>}
    {failed !== null && <p role="alert">{failed && <b>{failed} · </b>}{t.saveFailed}</p>}
    {searchable && <input type="search" placeholder={t.search} aria-label={t.search}
      value={query} onChange={e => search(e.target.value)} />}
    {!shown.length && <p>{inventory === undefined ? t.loading : inventory === null ? t.failed : t.empty}</p>}
    {shown.map(group => {
      const first = group[0], name = first.name;
      return <ExtensionRow key={name} item={first} language={language} saving={saving} save={save}
        remove={group.some(item => item.shared) ? async () => {
            if (!confirm(name + (language === "tr" ? " ortak koleksiyondan kaldırılsın mı?" : " — remove from the shared collection?"))) return;
            busy(true); failure(null);
            try { await post("collection", { type: "remove", name, confirmed: true }); retry(); }
            catch { failure(name); } finally { busy(false); }
        } : undefined}>
        {group.map(item => <div key={item.path}>
          <span title={item.description}>{reveal(item.description)}</span>
          <small title={item.shared ? item.path : project.folder + "/" + item.path}>
            {item.shared ? "BrainCode" : item.provider ? providerNames[item.provider] : t.skills} · {item.display ?? item.path}
          </small>
        </div>)}
      </ExtensionRow>;
    })}
  </div>;
}

export function ExtensionRow({ item, language, saving, save, children, remove, edit }: {
  item: Pick<Skill, "name" | "everywhere" | "project" | "enabled">; language: Language; saving: boolean;
  save: (action: SkillAction) => void; children: React.ReactNode; remove?: () => void; edit?: () => void;
}) {
  const { name, everywhere, project: override, enabled } = item;
  const t = copy[language];
  const label = (language === "tr" ? "Kaldır" : "Remove") + " · " + name;
  return <div className="extension-row">
    <div className="extension-info">
      <header><b>{name}</b>
        {edit && <button type="button" disabled={saving} onClick={edit}>{language === "tr" ? "Düzenle" : "Edit"}</button>}
        {remove && <button type="button" className="square" disabled={saving} title={label} aria-label={label} onClick={remove}><Icon name="trash" /></button>}
      </header>
      {children}
    </div>
        <div className="skill-controls">
          <label>{t.everywhere}
            <select aria-label={name + " · " + t.everywhere} disabled={saving} value={everywhere ? "on" : "off"}
              onChange={e => save({ type: "everywhere", name, enabled: e.target.value === "on" })}>
              <option value="on">{t.on}</option><option value="off">{t.off}</option>
            </select>
          </label>
          <label>{t.here}
            <select aria-label={name + " · " + t.here} disabled={saving} value={override === null ? "default" : override ? "on" : "off"}
              onChange={e => save({ type: "project", name, value: e.target.value })}>
              <option value="default">{t.inherit} · {enabled ? t.on : t.off}</option><option value="on">{t.on}</option><option value="off">{t.off}</option>
            </select>
          </label>
        </div>
  </div>;
}

export function slashEntries(provider: Provider, commands: Command[], skills: Skill[], query: string,
  language: Language, planning: boolean, supported: boolean) {
  const t = copy[language];
  const entries: Entry[] = [{ kind: "local", name: "model", description: t.model }];
  if (planning) entries.push({ kind: "local", name: "chat", description: t.chat });
  else if (supported) entries.push({ kind: "local", name: "plan", description: t.plan });
  for (const command of commands) entries.push({ ...command, kind: "command" });
  const local = new Set(skills.filter(s => !s.shared && (!s.provider || s.provider === provider)).map(s => s.name));
  for (const skill of skills) {
    if (skill.shared && local.has(skill.name)) continue;
    if (skill.enabled && (!skill.provider || skill.provider === provider)) entries.push({ ...skill, kind: "skill" });
  }
  return entries.filter(item => matches(item, query)).sort((a, b) =>
    Number(b.name.toLowerCase().startsWith(query)) - Number(a.name.toLowerCase().startsWith(query)));
}

type Props = { chat: number; project: number; folder: string; language: Language; draft: string; enabled: boolean;
  provider: Provider; commands?: Command[]; planning: boolean; supported: boolean;
  edit: (text: string) => void; plan: (active: boolean) => void; model: () => void };

export function useSlash(props: Props) {
  const { project, folder, language, draft, enabled, provider, commands, planning, supported } = props;
  const t = copy[language];
  const id = useId();
  const [focused, focus] = useState(false);
  const [closed, dismiss] = useState(false);
  const [index, highlight] = useState(0);
  const open = enabled && focused && !closed && /^\/[\p{L}\p{N}_.:-]*$/u.test(draft);
  const { inventory, retry } = useSkills(project, folder, open, props.chat);
  const entries = open ? slashEntries(provider, commands ?? [], inventory?.items ?? [], draft.slice(1).toLowerCase(), language, planning, supported) : [];
  const active = Math.min(index, entries.length - 1);
  useEffect(() => {
    if (open && active >= 0) document.getElementById(id + "-" + active)?.scrollIntoView({ block: "nearest" });
  }, [open, active, id]);

  function choose(item: Entry) {
    dismiss(true);
    if (item.kind === "local") {
      props.edit("");
      if (item.name === "model") props.model();
      else props.plan(item.name === "plan");
    } else {
      props.edit(item.kind === "command" ? "/" + item.name + " " : (item.shared ? "Use the shared skill in " : "Use the project skill in ") + item.path + ". ");
    }
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!open || event.nativeEvent.isComposing || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
    if (event.key === "Escape") dismiss(true);
    else if (entries.length && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      highlight((active + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length);
    } else if (event.key === "Enter" || (event.key === "Tab" && active >= 0)) {
      if (active >= 0) choose(entries[active]);
      else if (inventory !== undefined) dismiss(true);
    } else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  return {
    open, keyDown,
    input: {
      onFocus: () => { focus(true); dismiss(false); }, onBlur: () => focus(false),
      onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
        highlight(0); dismiss(false); props.edit(event.target.value);
      },
      "aria-controls": open ? id : undefined, "aria-autocomplete": "list" as const,
      "aria-activedescendant": active >= 0 ? id + "-" + active : undefined,
    },
    menu: open && <div className="slash-menu" onMouseDown={e => e.preventDefault()}>
      <div role="listbox" id={id} aria-label={t.title}>
        {entries.map((entry, i) => <button key={entry.path ?? entry.kind + entry.name} type="button"
          role="option" aria-selected={active === i} id={id + "-" + i} tabIndex={-1} onClick={() => choose(entry)}>
          <b>/{entry.name}</b>
          <small>{entry.kind === "local" ? t.local : entry.kind === "command" ? providerNames[provider] : entry.shared ? "BrainCode" : t.skills}</small>
          <span>{reveal(entry.description || entry.path || "")}</span>
          {entry.path && entry.description && <code>{entry.path}</code>}
        </button>)}
      </div>
      {inventory === undefined ? <small>{t.loading}</small> : inventory === null
        ? <button type="button" onClick={retry}>{t.failed} · {t.refresh}</button>
        : !entries.length && <small>{t.empty}</small>}
      {!commands && <small>{t.connect}</small>}
    </div>,
  };
}
