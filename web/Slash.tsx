import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { providerNames } from "./agents";
import type { Language } from "./language";
import { post, type Command, type Project, type Provider } from "./workspaceApi";
import { reveal } from "./Steps";
import "./slash.css";

const copy = {
  en: { title: "Commands and skills", local: "Local", skill: "Skill", skills: "Project skills", all: "Shared",
    model: "Choose an agent or model", plan: "Enable read-only planning", chat: "Leave planning and stay read-only",
    loading: "Loading skills…", empty: "No matching entries", failed: "Could not load skills", refresh: "Refresh",
    search: "Search skills", connect: "Connect an agent to see its commands." },
  tr: { title: "Komutlar ve beceriler", local: "Yerel", skill: "Beceri", skills: "Proje becerileri", all: "Ortak",
    model: "Ajan veya model seç", plan: "Salt okunur planlamayı aç", chat: "Planlamadan çık, salt okunur kal",
    loading: "Beceriler yükleniyor…", empty: "Eşleşme yok", failed: "Beceriler yüklenemedi", refresh: "Yenile",
    search: "Beceri ara", connect: "Komutlarını görmek için bir ajan bağla." },
};
type Skill = Command & { path: string; provider: Provider | null };
type Entry = Command & { kind: "local" | "skill" | "command"; path?: string };

function useSkills(project: number, folder: string, open: boolean, chat?: number) {
  const [items, set] = useState<Skill[] | null>();
  const [version, refresh] = useState(0);
  useEffect(() => {
    set(undefined);
    if (!open) return;
    const controller = new AbortController();
    post<{ items: Skill[] }>("skills", { project, folder, chat }, controller.signal).then(data => {
      if (!controller.signal.aborted) set(data.items);
    }).catch(() => { if (!controller.signal.aborted) set(null); });
    return () => controller.abort();
  }, [project, folder, open, version, chat]);
  return { items, retry: () => refresh(v => v + 1) };
}

function matches(item: Command, query: string) {
  return (item.name + " " + item.description).toLowerCase().includes(query.trim().toLowerCase());
}

export function SkillInventory({ project, language }: { project: Project; language: Language }) {
  const t = copy[language];
  const [query, search] = useState("");
  const { items, retry } = useSkills(project.id, project.folder, true, project.chat);
  const shown = items?.filter(item => matches(item, items.length >= 5 ? query : ""));
  return <details className="skill-inventory">
    <summary>{t.skills} · {project.name}</summary>
    <button type="button" onClick={retry}>{t.refresh}</button>
    {items && items.length >= 5 && <input type="search" placeholder={t.search} aria-label={t.search}
      value={query} onChange={e => search(e.target.value)} />}
    {!shown?.length && <p>{items === undefined ? t.loading : items === null ? t.failed : t.empty}</p>}
    {shown?.map(item => <div key={item.path}>
      <b>{item.name}</b> · {item.provider ? providerNames[item.provider] : t.all}
      <small>{reveal(item.description)}</small><code>{item.path}</code>
    </div>)}
  </details>;
}

export function slashEntries(provider: Provider, commands: Command[], skills: Skill[], query: string,
  language: Language, planning: boolean, supported: boolean) {
  const t = copy[language];
  const entries: Entry[] = [{ kind: "local", name: "model", description: t.model }];
  if (planning) entries.push({ kind: "local", name: "chat", description: t.chat });
  else if (supported) entries.push({ kind: "local", name: "plan", description: t.plan });
  for (const command of commands) entries.push({ ...command, kind: "command" });
  for (const skill of skills) {
    if (!skill.provider || skill.provider === provider) entries.push({ ...skill, kind: "skill" });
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
  const { items, retry } = useSkills(project, folder, open, props.chat);
  const entries = open ? slashEntries(provider, commands ?? [], items ?? [], draft.slice(1).toLowerCase(), language, planning, supported) : [];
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
      props.edit(item.kind === "command" ? "/" + item.name + " " : "Use the project skill in " + item.path + ". ");
    }
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!open || event.nativeEvent.isComposing || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
    if (event.key === "Escape") dismiss(true);
    else if (entries.length && ["ArrowUp", "ArrowDown"].includes(event.key)) {
      highlight((active + (event.key === "ArrowDown" ? 1 : -1) + entries.length) % entries.length);
    } else if (event.key === "Enter" || (event.key === "Tab" && active >= 0)) {
      if (active >= 0) choose(entries[active]);
      else if (items !== undefined) dismiss(true);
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
          <small>{entry.kind === "local" ? t.local : entry.kind === "command" ? providerNames[provider] : t.skill}</small>
          <span>{reveal(entry.description || entry.path || "")}</span>
          {entry.path && entry.description && <code>{entry.path}</code>}
        </button>)}
      </div>
      {items === undefined ? <small>{t.loading}</small> : items === null
        ? <button type="button" onClick={retry}>{t.failed} · {t.refresh}</button>
        : !entries.length && <small>{t.empty}</small>}
      {!commands && <small>{t.connect}</small>}
    </div>,
  };
}
