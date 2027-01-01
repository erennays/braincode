import { UsageHistory } from "./UsageHistory";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { stepFocus } from "./ActionMenu";
import { defaults, type useAppearance } from "./Appearance";
import { Automation } from "./Automation";
import { BrainSettings } from "./Brain";
import { ProjectForm, type Run } from "./Dialogs";
import { editorName } from "./editors";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { DevicePanel } from "./Pairing";
import { HostPreferences } from "./Preferences";
import { Profiles } from "./Profiles";
import { searchSettings, sections, settings, type Section, type Setting } from "./settingsIndex";
import { ThemeEditor } from "./ThemeEditor";
import { ShortcutEditor } from "./ShortcutEditor";
import type { Command } from "./Palette";
import type { useSidebarSettings } from "./SidebarSettings";
import { Mcp } from "./Mcp";
import { SkillInventory } from "./Slash";
import { post } from "./workspaceApi";
import type { Action, Chat, Project, Selection, Snapshot } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";
import "./settings.css";

const sectionIcons = {
  general: "sliders", appearance: "contrast", sidebar: "sidebar", chat: "chat", shortcuts: "keyboard",
  accounts: "robot", skills: "layers", mcp: "plug", automation: "clock", phone: "phone",
  brain: "brain", updates: "update", archive: "archive",
} as const;

const copy = {
  en: {
    title: "Settings", find: "Search settings", none: "No matching settings.", back: "All settings", close: "Close settings",
    discard: "Close settings and lose what you typed?", local: "These choices apply to this device.", reset: "Restore defaults",
    system: "System", dark: "Dark", light: "Light",
    mono: "Monospace", auto: "Automatic", h12: "12 hours", h24: "24 hours", empty: "Empty projects", show: "Show", hide: "Hide", usual: "Default",
    normal: "Normal", wide: "Wide", full: "Full width", steer: "Join the work", queue: "Wait in the queue",
    project: "Open a project first to see its skills.",
  },
  tr: {
    title: "Ayarlar", find: "Ayarlarda ara", none: "Eşleşen ayar yok.", back: "Tüm ayarlar", close: "Ayarları kapat",
    discard: "Ayarlar kapansın mı? Yazdıkların kaybolacak.", local: "Bu seçimler yalnızca bu cihazda geçerli.", reset: "Varsayılanlara dön",
    system: "Sistem", dark: "Koyu", light: "Açık",
    mono: "Eş aralıklı", auto: "Otomatik", h12: "12 saat", h24: "24 saat", empty: "Boş projeler", show: "Göster", hide: "Gizle", usual: "Varsayılan",
    normal: "Normal", wide: "Geniş", full: "Tam genişlik", steer: "İşe katılsın", queue: "Sırada beklesin",
    project: "Skill’leri görmek için önce bir proje aç.",
  },
};

export type SettingsProps = {
  commands: Command[];
  language: Language; initial?: Section; target?: Setting; close: () => void; locked: boolean; alert: ReactNode;
  editors: string[]; editor?: string; chooseEditor: (id: string) => void;
  languageControl: ReactNode; updates: ReactNode;
  appearance: ReturnType<typeof useAppearance>; sidebar: ReturnType<typeof useSidebarSettings>;
  state: Snapshot; project?: Project; projects: Project[]; chats: Chat[]; emptyProjects: Project[];
  archived: Project[]; archivedChats: Chat[]; run: Run;
  restore: (target: Selection, action: Action) => void; open: (project: number, chat: number) => void;
};

export function Row({ id, language, children, wide = false }: { id: Setting; language: Language; children: ReactNode; wide?: boolean }) {
  const { name, help } = settings[id];
  return <div className={wide ? "set-row wide" : "set-row"} id={"set-" + id}>
    <span>{id === "language" || wide ? <b>{name[language]}</b> : <label htmlFor={"input-" + id}>{name[language]}</label>}<small>{help[language]}</small></span>{children}
  </div>;
}

export function Settings(props: SettingsProps) {
  const { language, close, locked, appearance, sidebar, state, project, projects, chats, run } = props;
  const t = copy[language];
  const w = workspaceCopy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [section, go] = useState(props.initial);
  const [visited, visit] = useState<Section[]>([]);
  const [query, setQuery] = useState("");
  const [found, find] = useState(props.target);
  const shown = section ?? "general";
  if (!visited.includes(shown)) visit([...visited, shown]);
  const selection: Selection = { project: project?.id ?? null, chat: state.chat };
  const results = searchSettings(query);

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    if (matchMedia("(pointer: fine)").matches) element.querySelector<HTMLElement>("input[type=search]")?.focus();
    return () => element.close();
  }, []);
  useEffect(() => {
    if (!found) return;
    const row = document.getElementById("set-" + found);
    row?.scrollIntoView({ block: "center" });
    row?.querySelector<HTMLElement>("select, input, button")?.focus();
    row?.toggleAttribute("data-found", true);
    return () => row?.removeAttribute("data-found");
  }, [found]);
  /** Only a phone shows the list and the section one at a time, so only there does focus have to follow. */
  function show(next?: Section) {
    const previous = section;
    find(undefined);
    go(next);
    requestAnimationFrame(() => {
      const root = dialog.current;
      root?.querySelector(".set-body")?.scrollTo(0, 0);
      root?.querySelector<HTMLElement>(next ? ".set-back" : `[data-id=${previous}]`)?.focus();
    });
  }
  function leave() {
    // Forms mark themselves while they hold text that was not saved.
    if (locked || (dialog.current?.querySelector("[data-draft=true]") && !confirm(t.discard))) return;
    close();
  }
  function select(name: "mode" | "font" | "clock" | "size" | "measure" | "follow", options: [value: string, label: string][]) {
    return <Row id={name} language={language}>
      <select id={"input-" + name} name={name} value={appearance.settings[name]} onChange={e => appearance.change({ [name]: e.target.value })}>
        {options.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
    </Row>;
  }
  function toggle(name: "reduce" | "compact" | "wrap" | "alerts" | "titles" | "recent" | "hideEmpty") {
    const own = name === "recent" || name === "hideEmpty";
    return <Row id={name} language={language}>
      <input id={"input-" + name} name={name} type="checkbox" checked={own ? sidebar.settings[name] : appearance.settings[name]}
        onChange={e => own ? sidebar.change({ [name]: e.target.checked }) : appearance.change({ [name]: e.target.checked })} />
    </Row>;
  }
  function content(id: Section) {
    const visible = id === shown;
    switch (id) {
      case "general": return <>
        <div className="set-group">
          <Row id="language" language={language}>{props.languageControl}</Row>
          {select("clock", [["auto", t.auto], ["12", t.h12], ["24", t.h24]])}
          {!!props.editors.length && <Row id="editor" language={language}>
            <select id="input-editor" value={props.editor} onChange={e => props.chooseEditor(e.target.value)}>
              {props.editors.map(id => <option key={id} value={id}>{editorName(id, language)}</option>)}
            </select>
          </Row>}
        </div>
        <div className="set-group"><HostPreferences language={language} /></div>
        <div className="set-group"><UsageHistory language={language}/></div>
        <div className="set-group"><Row id="root" language={language} wide>
          <ProjectForm key={state.root} kind="root" text={w} state={state} run={run} /></Row></div>
        <div className="set-group"><div className="set-row" id="set-responsibility"><span>{settings.responsibility.name[language]}<small>{settings.responsibility.help[language]}</small></span></div></div>
      </>;
      case "appearance": return <>
        <div className="set-group">
          {select("mode", [["dark", t.dark], ["light", t.light], ["system", t.system]])}
          <ThemeEditor language={language} appearance={appearance} />
          {select("font", [["system", "Inter"], ["mono", t.mono]])}
          {toggle("reduce")}
        </div>
        <div className="set-foot"><small>{t.local}</small><button onClick={() => {
          const { mode, dark, light, font, reduce } = defaults;
          appearance.change({ mode, dark, light, font, reduce });
        }}>{t.reset}</button></div>
      </>;
      case "sidebar": return <>
        <div className="set-group">{toggle("recent")}{toggle("compact")}{toggle("hideEmpty")}</div>
        <IdleSettings language={language} />
        {!!props.emptyProjects.length && <><h4>{t.empty}</h4><div className="set-group">
          {props.emptyProjects.map(item => <div className="set-row" key={item.id}>
            <span><label htmlFor={"empty-" + item.id}>{item.name}</label><small>{item.folder}</small></span>
            <select id={"empty-" + item.id} value={sidebar.settings.exceptions[item.id] ?? ""} onChange={event => {
              const exceptions = { ...sidebar.settings.exceptions };
              const value = event.target.value;
              if (value === "show" || value === "hide") exceptions[item.id] = value;
              else delete exceptions[item.id];
              sidebar.change({ exceptions });
            }}>
              <option value="">{t.usual}</option><option value="show">{t.show}</option><option value="hide">{t.hide}</option>
            </select>
          </div>)}
        </div></>}
      </>;
      case "chat": return <div className="set-group">
        {select("size", ["13", "14", "15", "16", "18"].map(value => [value, value + " px" + (value === defaults.size ? " · " + t.usual : "")]))}
        {select("measure", [["normal", t.normal], ["wide", t.wide], ["full", t.full]])}
        {select("follow", [["steer", t.steer], ["queue", t.queue]])}
        {toggle("wrap")}{toggle("alerts")}{toggle("titles")}
      </div>;
      case "shortcuts": return <Block id="shortcuts" language={language}><ShortcutEditor commands={props.commands} language={language} /></Block>;
      case "accounts": return <Block id="profiles" language={language}><Profiles language={language} projects={projects} /></Block>;
      case "skills": return <Block id="skills" language={language}>{project
        ? <SkillInventory key={project.id + project.folder} project={project} language={language} /> : <p>{t.project}</p>}</Block>;
      case "mcp": return <Block id="mcp" language={language}>{project
        ? <Mcp key={project.id + project.folder} project={project} language={language} /> : <p>{language === "tr" ? "Önce bir proje aç." : "Open a project first."}</p>}</Block>;
      case "automation": return <Block id="automation" language={language}><Automation language={language} projects={projects} chats={chats} visible={visible}
        current={{ project: project?.id, chat: state.chat ?? undefined }} open={props.open} /></Block>;
      case "phone": return <Block id="devices" language={language}><DevicePanel language={language} visible={visible} /></Block>;
      case "brain": return <Block id="brain" language={language}><BrainSettings selection={selection} language={language} /></Block>;
      case "updates": return <Block id="updates" language={language}>{props.updates}</Block>;
      case "archive": return <Block id="archive" language={language}>
        {!props.archived.length && !props.archivedChats.length && <p>{w.noArchive}</p>}
        {props.archived.map(item => <div key={item.id} className="row archived"><span>{item.name}</span>
          <button onClick={() => props.restore({ project: item.id, chat: null }, { type: "archiveProject", value: false })}>{w.restore}</button></div>)}
        {props.archivedChats.map(item => <div key={item.id} className="row archived">
          <span>{projects.find(owner => owner.id === item.project)?.name} · {item.title}</span>
          <button onClick={() => props.restore({ project: item.project, chat: item.id }, { type: "archiveChat", value: false })}>{w.restore}</button></div>)}
      </Block>;
    }
  }
  return <dialog className="settings-view" ref={dialog} aria-label={t.title} data-section={!!section} onClose={close}
    onKeyDown={event => {
      if (event.key !== "/" || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        !(event.target instanceof HTMLElement) || event.target.isContentEditable ||
        event.target.closest("input:not([type=checkbox]), textarea, select, .recording") ||
        !matchMedia("(min-width: 721px)").matches) return;
      event.preventDefault();
      event.currentTarget.querySelector<HTMLInputElement>(".set-search input")?.select();
    }}
    onCancel={event => {
      if (event.target !== event.currentTarget) return;
      event.preventDefault();
      if (query) setQuery(""); else leave();
    }}>
    <div className="set-nav">
      <div className="set-head"><h2>{t.title}</h2>
        <button className="square" aria-label={t.close} disabled={locked} onClick={leave}><Icon name="close" /></button></div>
      <div className="set-search"><Icon name="search" /><input type="search" value={query} maxLength={80} placeholder={t.find} aria-label={t.find}
        onChange={e => setQuery(e.target.value)} onKeyDown={e => {
          if (e.key !== "ArrowDown") return;
          e.preventDefault();
          dialog.current?.querySelector<HTMLElement>(".set-list button")?.focus();
        }} /><kbd aria-hidden="true">/</kbd></div>
      <div className="set-list" onKeyDown={e => stepFocus(e, e.currentTarget)}>
        {query.trim() ? <>
          {!results.length && <p role="status">{t.none}</p>}
          {results.map(key => <button key={key} onClick={() => { show(settings[key].in); setQuery(""); requestAnimationFrame(() => find(key)); }}>
            <span>{settings[key].name[language]}<small>{sections.find(item => item.id === settings[key].in)!.title[language]}</small></span>
          </button>)}
        </> : sections.map(item => <div key={item.id}>
          {"group" in item && <p>{item.group[language]}</p>}
          <button aria-current={section === item.id || (!section && item.id === "general") ? "page" : undefined}
            data-id={item.id} onClick={() => show(item.id)}><Icon name={sectionIcons[item.id]} /><span>{item.title[language]}</span><Icon name="right" /></button>
        </div>)}
      </div>
    </div>
    <div className="set-body">
      <button className="set-back" onClick={() => show()}><Icon name="left" />{t.back}</button>
      <button className="square set-close" aria-label={t.close} disabled={locked} onClick={leave}><Icon name="close" /></button>
      <fieldset disabled={locked}>
        {props.alert}
        {sections.filter(item => visited.includes(item.id)).map(item => <section key={item.id} hidden={item.id !== shown} aria-label={item.title[language]}>
          <h3>{item.title[language]}</h3>{content(item.id)}
        </section>)}
      </fieldset>
    </div>
  </dialog>;
}

function Block({ id, language, children }: { id: Setting; language: Language; children: ReactNode }) {
  return <div className="set-block" id={"set-" + id}><small>{settings[id].help[language]}</small>{children}</div>;
}

function IdleSettings({ language }: { language: Language }) {
  const t = workspaceCopy[language];
  const tr = language === "tr";
  const [saved, save] = useState<number>();
  const [days, change] = useState("0");
  const [count, preview] = useState<number>();
  const [failed, fail] = useState(false);
  const [busy, lock] = useState(false);
  const enabled = days !== "0";
  const value = Number(days);
  const dirty = saved !== undefined && (saved !== value || days === "");
  const valid = !enabled || (Number.isInteger(value) && value >= 1 && value <= 90);

  useEffect(() => {
    const controller = new AbortController();
    void post<{ days: number }>("idle", { type: "load" }, controller.signal).then(result => {
      save(result.days);
      change(String(result.days));
    }).catch(() => { if (!controller.signal.aborted) fail(true); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    if (!dirty || !enabled || !valid) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void post<{ count: number }>("idle", { type: "preview", days: value }, controller.signal)
        .then(result => { if (!controller.signal.aborted) preview(result.count); })
        .catch(() => { if (!controller.signal.aborted) fail(true); });
    }, 180);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [dirty, enabled, valid, value]);

  function edit(next: string) {
    change(next);
    preview(undefined);
    fail(false);
  }
  async function apply() {
    lock(true);
    try {
      await post("idle", { type: "save", days: value, previous: saved });
      save(value);
      preview(undefined);
    } catch { fail(true); }
    finally { lock(false); }
  }
  return <div className="set-group" data-draft={dirty}>
    <Row id="idle" language={language}>
      <input id="input-idle" type="checkbox" disabled={busy || saved === undefined} checked={enabled}
        onChange={e => edit(e.target.checked ? String(saved || 3) : "0")} />
    </Row>
    {(enabled || dirty) && <div className="idle-days">
      {enabled && <label>{tr ? "Hareketsiz geçen gün" : "Days idle"}
        <input type="number" min={1} max={90} required disabled={busy} value={days}
          onChange={e => edit(e.target.value === "0" ? "" : e.target.value)} />
      </label>}
      <small role="status">{!valid ? (tr ? "1–90 gün seç." : "Choose 1–90 days.") :
        dirty && enabled && count !== undefined ? (tr ? `Şimdi taşınacak sohbet sayısı: ${count}` : `Conversations to move now: ${count}`) : ""}</small>
      {dirty && <button className="primary" disabled={busy || !valid || (enabled && count === undefined)} onClick={apply}>{t.save}</button>}
    </div>}
    {failed && <p role="alert">{t.offline}</p>}
  </div>;
}
