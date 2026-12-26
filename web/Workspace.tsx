import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Language } from "./language";
import { searchMessages, type MessageHit, type Chat, browse, lastSelection, workspace, type Action, type Project, type Selection, type Snapshot } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";
import { AppearanceForm, useAppearance } from "./Appearance";
import { GitPanel } from "./GitPanel";
import { Files } from "./Files";
import { Composer } from "./Composer";
import { LabelEditor, LabelText, labelChoices, useLabels } from "./Labels";
import { SidebarSettings, byActivity, useSidebarSettings, visibleProject } from "./SidebarSettings";
import { Split } from "./Split";
import { History } from "./History";
import { choices, colorKey, colors, projectColors, type Color } from "./projectColors";
import { Icon } from "./Icon";
import "./workspace.css";

const TerminalPanel = lazy(() => import("./TerminalPanel"));

type Text = typeof workspaceCopy.en;
type Dialog = "split" | "sidebarSettings" | "labels" | "projectColor" | "appearance" | "add" | "edit" | "root" | "newChat" | "rename" | "archive" | "remove" | "delete" | "search" | "createProject";
function FolderField({ text, value, set, required, id = "folder" }: {
  text: Text; value: string; set: (value: string) => void; required: boolean; id?: string;
}) {
  const [listing, show] = useState<Awaited<ReturnType<typeof browse>>>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function visit(path: string) {
    setBusy(true);
    setFailed(false);
    try { show(await browse(path || "~")); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <>
    <label htmlFor={id}>{required ? text.folder : text.rootLabel}</label>
    <div className="path-input">
      <input required={required} id={id} placeholder={required ? text.path : text.managed}
        value={value} onChange={e => { set(e.target.value); show(undefined); setFailed(false); }} />
      <button type="button" className="secondary" disabled={busy} onClick={() => visit(value)}><Icon name="open" />{busy ? text.loading : text.browse}</button>
    </div>
    {failed && <p className="folder-error" role="alert">{text.folderError}</p>}
    {listing && <fieldset disabled={busy} className="picker">
      <code>{listing.path}</code>
      <div>
        {listing.parent && <button type="button" onClick={() => visit(listing.parent!)}><Icon name="left" />{text.up}</button>}
        {listing.children.map(child => <button type="button" key={child}
          onClick={() => visit(listing.path.replace(/[\\/]$/, "") + "/" + child)}>
          <Icon name="folder" />{child}
        </button>)}
        {!listing.children.length && <small>{text.empty}</small>}
      </div>
      <button type="button" onClick={() => { set(listing.path); show(undefined); setFailed(false); }}>
        <Icon name="check" />{text.use}
      </button>
    </fieldset>}
  </>;
}

type Run = (action: Action, selection?: Selection, target?: MessageHit) => Promise<boolean>;

function ProjectForm({ kind, state, project, text, run, inline = false, busy = false }: {
  kind: "root" | "add" | "edit" | "createProject"; state: Snapshot; project?: Project; text: Text; run: Run; inline?: boolean; busy?: boolean;
}) {
  const editing = kind === "edit";
  const adding = kind === "add" || kind === "createProject";
  const nameId = inline ? "first-name" : "name";
  const suggested = state.projects.find(item => item.shared && !item.archived);
  const [customName, setName] = useState(editing ? project!.name : undefined);
  const [folder, setFolder] = useState(kind === "root" ? state.root ?? "" : editing ? project!.folder : suggested?.folder ?? "");
  const [existing, setExisting] = useState(kind !== "createProject");
  const [shared, setShared] = useState(editing ? project!.shared : false);
  const leaf = folder.trim().split(/[\\/]/).filter(Boolean).at(-1);
  const name = customName ?? (existing && leaf && !/^(~|[A-Za-z]:|\.{1,2})$/.test(leaf) ? Array.from(leaf).slice(0, 100).join("") : "");
  return <form className="project-form" onSubmit={e => {
    e.preventDefault();
    if (kind === "root") void run({ type: "root", folder: folder.trim() || null });
    else if (editing) void run({ type: "edit", name, folder: folder.trim(), shared });
    else void run({ type: "add", name, folder: existing ? folder.trim() : null, shared: existing && shared });
  }}>
    {adding && <div className="modes">
      <button type="button" aria-pressed={existing} onClick={() => setExisting(true)}>
        <Icon name="open" />{text.open}
      </button>
      <button type="button" aria-pressed={!existing} onClick={() => setExisting(false)}>
        <Icon name="add" />{text.createProject}
      </button>
    </div>}
    {existing && <FolderField text={text} value={folder} set={setFolder}
      id={inline ? "first-folder" : "folder"} required={kind !== "root"} />}
    {kind !== "root" && <>
      <label htmlFor={nameId}>{text.name}</label>
      <input id={nameId} required maxLength={100} value={name} onChange={e => setName(e.target.value)} />
    </>}
    {!existing && <small>{text.rootLabel} · {state.root ?? text.managed}</small>}
    {kind !== "root" && existing && <label className="sharing">
      <input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} />{text.shared}
    </label>}
    <div className="form-buttons">
      {kind === "root" && <button type="button" onClick={() => setFolder("")}>{text.reset}</button>}
      <button className="primary" disabled={busy}>{adding ? (existing ? text.add : text.create) : text.save}</button>
    </div>
  </form>;
}

function Modal({ title, children, close, text }: {
  title: string; children: ReactNode; close: () => void; text: Text;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("input:not([type=checkbox])")?.focus();
    return () => dialog.close();
  }, []);
  return <dialog className="workspace-dialog" ref={ref} aria-labelledby="modal-title" onCancel={close}>
    <div className="row">
      <h2 id="modal-title">{title}</h2>
      <button className="square" aria-label={text.close} onClick={close}><Icon name="close" /></button>
    </div>
    {children}
  </dialog>;
}

function failure(error: unknown, t: Text) {
  const key = error instanceof Error ? error.message : "";
  if (key === "terminalOpen") return t.terminalOpen;
  if (key === "running") return t.running;
  if (key === "folder") return t.folderError;
  if (key === "invalid" || key === "storage" || key === "duplicate" || key === "stale") return t[key];
  return t.offline;
}

function stillOpen(view: Snapshot, data: Snapshot) {
  return data.chats.some(c => c.id === view.chat && c.project === view.project && !c.archived)
    && data.projects.some(p => p.id === view.project && !p.archived);
}

function shareMetadata(view: Snapshot | undefined, data: Snapshot) {
  if (!view || view.revision > data.revision) return view;
  return { ...view, revision: data.revision, chats: data.chats, projects: data.projects };
}

export function Workspace({ language, host, languageControl }: {
  language: Language; host: ReactNode; languageControl: ReactNode;
}) {
  const t = workspaceCopy[language];
  const appearance = useAppearance();
  const tags = useLabels();
  const sidebar = useSidebarSettings();
  const [labelFilter, filterBy] = useState<{ project: number; value: string }>();
  const [accents, setAccents] = useState(projectColors);
  function markProject(id: number, color?: Color) {
    const next = { ...accents };
    if (color) next[id] = color;
    else delete next[id];
    setAccents(next);
    try { localStorage.setItem(colorKey, JSON.stringify(next)); }
    catch { /* Keep the selection in memory if storage is unavailable. */ }
  }
  const clock = appearance.settings.clock;
  const [state, update] = useState<Snapshot>();
  const [side, setSide] = useState<Snapshot>();
  const [focused, focus] = useState<number>();
  const [wide, setWide] = useState(() => matchMedia("(min-width: 1050px)").matches);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error>();
  const [modal, setModal] = useState<Dialog>();
  const [open, setOpen] = useState(false);
  const [compact, setCompact] = useState(() => matchMedia("(max-width: 800px)").matches);
  const [panel, setPanel] = useState<{ project: number; kind: "git" | "files" }>();
  const [terminal, setTerminal] = useState<number>();
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<MessageHit>();
  const [showAll, setShowAll] = useState(false);
  const drawer = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const restoreToggle = useRef(false);
  const menu = useRef<HTMLDetailsElement>(null);
  const firstRun = state?.projects.length === 0;
  const visible = !!state && !firstRun && (compact ? open : !collapsed);
  const hideMenu = () => { if (menu.current) menu.current.open = false; };
  const showSearch = () => { setQuery(""); setModal("search"); };
  const toggleSidebar = () => {
    restoreToggle.current = true;
    if (compact) setOpen(!open);
    else setCollapsed(!collapsed);
  };
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const project = state?.projects.find(p => p.id === state.project);
  const panelKind = panel && panel.project === project?.id ? panel.kind : undefined;
  function togglePanel(kind: "git" | "files") {
    setPanel(project && panelKind !== kind ? { project: project.id, kind } : undefined);
  }
  const chat = state?.chats.find(c => c.id === state.chat);
  const secondary = wide && !panelKind && side?.chat && side.chat !== chat?.id ? side : undefined;
  const activePane = secondary?.chat === focused && focused ? focused : chat?.id;
  const attachmentChat = activePane === chat?.id || secondary?.project === project?.id ? activePane : undefined;
  const current = { project: project?.id ?? null, chat: chat?.id ?? null };

  const run: Run = async (action, selection = current, target) => {
    if (busy) return false;
    setBusy(true);
    setError(undefined);
    try {
      const data = await workspace(action, selection, state?.revision);
      update(data);
      if (side && (!data.chat || side.chat === data.chat || !stillOpen(side, data))) {
        setSide(undefined);
        focus(undefined);
      } else if (side && action.type === "load") {
        void workspace({ type: "load" }, { project: side.project, chat: side.chat }).then(result => {
          setSide(previous => !previous || previous.chat !== side.chat || previous.revision > result.revision
            ? previous : result.chat ? result : undefined);
        }).catch(() => setError(new Error("offline")));
      } else if (side) setSide(previous => shareMetadata(previous, data));
      if (data.project !== state?.project || action.type === "newChat" ||
          (data.chat && labelFilter?.value && !tags.labels[data.chat]?.includes(labelFilter.value))) {
        filterBy(undefined);
      }
      if (action.type === "removeChat" || action.type === "removeProject") {
        const remaining = new Set(data.chats.map(chat => chat.id));
        tags.save(Object.fromEntries(Object.entries(tags.labels).filter(([id]) => remaining.has(Number(id)))));
      }
      if (action.type === "removeProject" && project && accents[project.id]) markProject(project.id);
      setHighlight(target);
      setOpen(false);
      setModal(undefined);
      try { localStorage.setItem("braincode.selection", JSON.stringify({ project: data.project, chat: data.chat })); }
      catch { /* Selection remains available for this session. */ }
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error());
      return false;
    } finally { setBusy(false); }
  };
  async function openSide(next: Chat) {
    setBusy(true);
    try {
      const data = await workspace({ type: "load" }, { project: next.project, chat: next.id });
      if (!data.chat || !state || !stillOpen(state, data)) throw new Error("stale");
      setPanel(undefined);
      setSide(data);
      focus(next.id);
      setModal(undefined);
      setError(undefined);
    } catch (cause) { setError(cause instanceof Error ? cause : new Error()); }
    finally { setBusy(false); }
  }

  function receive(data: Snapshot, source: number) {
    update(previous => {
      if (!previous || previous.revision > data.revision) return previous;
      if (previous.chat === source) return data;
      return stillOpen(previous, data) ? shareMetadata(previous, data) : previous;
    });
    setSide(previous => {
      if (!previous || previous.revision > data.revision) return previous;
      if (previous.chat === source) return data.chat ? data : undefined;
      return stillOpen(previous, data) ? shareMetadata(previous, data) : undefined;
    });
  }

  async function saveSide(view: Snapshot, body: string) {
    if (busy || !view.chat) return false;
    setBusy(true);
    try {
      const data = await workspace({ type: "message", body }, { chat: view.chat, project: view.project }, view.revision);
      receive(data, view.chat);
      setError(undefined);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error());
      return false;
    } finally { setBusy(false); }
  }

  const refreshOnFocus = useEffectEvent(() => {
    if (state && !busy && !modal && !error && !open && !document.querySelector("dialog[open]")) void run({ type: "load" });
  });
  useEffect(() => {
    void run({ type: "load" }, lastSelection());
    const refresh = () => refreshOnFocus();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, []);
  const shortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !state || firstRun || modal || document.querySelector("dialog[open]")) return;
    if (event.key === "Escape") {
      if (menu.current?.open) {
        hideMenu();
        menu.current.querySelector("summary")?.focus();
      } else if (open) {
        toggleSidebar();
      }
    }
    if (event.ctrlKey || event.metaKey) {
      const key = event.key.toLowerCase();
      if (key === "k" && state && !busy) { event.preventDefault(); showSearch(); }
      if (key === "b" && !event.repeat) { event.preventDefault(); toggleSidebar(); }
    }
  });
  useEffect(() => {
    const wideScreen = matchMedia("(min-width: 1050px)");
    const resizeDeck = () => setWide(wideScreen.matches);
    wideScreen.addEventListener("change", resizeDeck);
    const media = matchMedia("(max-width: 800px)");
    const resize = () => { setCompact(media.matches); setOpen(false); };
    const click = (e: Event) => { if (!menu.current?.contains(e.target as Node)) hideMenu(); };
    const keydown = (e: KeyboardEvent) => shortcut(e);
    media.addEventListener("change", resize);
    window.addEventListener("keydown", keydown);
    document.addEventListener("pointerdown", click);
    document.addEventListener("focusin", click);
    return () => {
      wideScreen.removeEventListener("change", resizeDeck);
      media.removeEventListener("change", resize);
      window.removeEventListener("keydown", keydown);
      document.removeEventListener("pointerdown", click);
      document.removeEventListener("focusin", click);
    };
  }, []);
  useLayoutEffect(() => {
    if (!restoreToggle.current) return;
    restoreToggle.current = false;
    const control = visible ? drawer.current?.querySelector<HTMLButtonElement>(".brand-row .square") : toggle.current;
    control?.focus();
  }, [visible]);
  const select = (project: number | null, chat: number | null = null) => run({ type: "load" }, { project, chat });
  const active = state?.projects.filter(p => !p.archived) ?? [];
  const archived = state?.projects.filter(p => p.archived) ?? [];
  const activeNames = new Map(active.map(p => [p.id, p.name]));
  const archivedChats = state?.chats.filter(c => c.archived && activeNames.has(c.project)) ?? [];
  const activeChats = state?.chats.filter(c => !c.archived && activeNames.has(c.project)) ?? [];
  if (sidebar.settings.recent) activeChats.sort(byActivity);
  const populated = new Set(activeChats.map(c => c.project));
  const sidebarProjects = active.filter(p => visibleProject(p.id, populated, sidebar.settings));
  const projectChats = activeChats.filter(c => c.project === project?.id);
  const availableLabels = labelChoices(projectChats, tags.labels);
  const filter = labelFilter && labelFilter.project === project?.id && availableLabels.includes(labelFilter.value)
    ? labelFilter.value : "";
  const chats = filter ? projectChats.filter(c => tags.labels[c.id]?.includes(filter)) : projectChats;
  const alert = error && <div className="problem" role="alert">
    {failure(error, t)} <button onClick={() => run({ type: "load" })}>{t.refresh}</button>
  </div>;
  const matches = modal === "search" ? [
    ...active.map(p => ({ key: "p" + p.id, project: p.id, chat: null, name: p.name, detail: p.folder })),
    ...activeChats.map(c => ({
      key: "c" + c.id, project: c.project, chat: c.id, name: c.title, detail: activeNames.get(c.project)!,
    })),
  ].filter(item => item.name.toLocaleLowerCase(language).includes(query.trim().toLocaleLowerCase(language))) : [];
  const modifier = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl";
  const addChat = <button className="primary" disabled={!state?.available || busy} onClick={() => setModal("newChat")}>
    <Icon name="add" />{t.newChat}
  </button>;

  function pane(view: Snapshot, primary: boolean) {
    const conversation = view.chats.find(item => item.id === view.chat)!;
    const owner = view.projects.find(item => item.id === view.project)!;
    const id = conversation.id;
    const body = drafts[id] ?? "";
    return {
      id, name: owner.name + " / " + conversation.title,
      content: <>
        {!primary && !view.available && <div className="problem">{t.missing}</div>}
        <History chat={conversation} messages={view.messages} language={language} clock={clock}
          highlight={primary ? highlight : undefined} />
        <Composer state={view} folder={owner.folder} language={language} draft={body} modifier={modifier} busy={busy}
          edit={value => setDrafts(values => ({ ...values, [id]: value }))}
          save={() => primary ? run({ type: "message", body }) : saveSide(view, body)}
          refresh={data => receive(data, id)} />
      </>,
    };
  }

  const attach = attachmentChat ? (value:string) => {
    const draft = drafts[attachmentChat] ?? "";
    const next = draft ? draft + "\n" + value : value;
    if (next.length <= 120000) setDrafts({ ...drafts, [attachmentChat]: next });
    else setError(new Error("invalid"));
  } : undefined;
  const preferences = <>
    <button disabled={!state} onClick={() => setModal("root")}><Icon name="sliders" />{t.root}</button>
    <button className="appearance" disabled={!state} aria-label={t.appearance} title={t.appearance} onClick={() => setModal("appearance")}>
      <Icon name="contrast" /><span>{t.appearance}</span>
    </button>
    {languageControl}
  </>;

  return <div className={firstRun ? "workspace first-run" : "workspace"}>
    {!open && <a className="skip" href="#content" onClick={event => {
      event.preventDefault();
      document.getElementById("content")?.focus();
    }}>{t.jump}</a>}
    {open && <button className="backdrop" tabIndex={-1} aria-label={t.close} onClick={toggleSidebar} />}
    {state && !firstRun && <aside ref={drawer} id="sidebar" hidden={!visible} aria-label={t.projects}>
      <div className="brand-row">
        <button className="brand" title={t.home} onClick={() => select(null)}>BrainCode</button>
        <button className="square" title={t.sidebar} aria-label={t.sidebar} aria-expanded="true" aria-controls="sidebar" onClick={toggleSidebar}>
          <Icon name={compact ? "close" : "sidebar"} />
        </button>
      </div>
      <div className="navigation">
        <button className="search" onClick={showSearch} disabled={!state}>
          <Icon name="search" />{t.search}<kbd>{modifier} K</kbd>
        </button>
        <button className="archives" disabled={!state} onClick={() => setModal("archive")}>
          <Icon name="archive" />{t.archives}
          {archived.length + archivedChats.length > 0 && <small>{archived.length + archivedChats.length}</small>}
        </button>
      </div>
      <div className="side-heading">
        <button className="project-index" onClick={() => select(null)}>{t.projects}</button>
        <button className="square sidebar-options" aria-label={t.sidebarSettings} title={t.sidebarSettings}
          onClick={() => setModal("sidebarSettings")}><Icon name="sliders" /></button>
        <button className="square add-project" title={t.add} aria-label={t.add} disabled={!state || busy}
          onClick={() => setModal("add")}><Icon name="add" /></button>
      </div>
      <nav aria-label={t.projects}>
        {sidebarProjects.map(p => <div key={p.id} className={populated.has(p.id) ? undefined : "empty-project"}>
          <button data-accent={accents[p.id]} className={p.id === project?.id ? "current-project" : undefined} title={p.folder} aria-current={p.id === project?.id && !chat} onClick={() => select(p.id)}>
            <Icon name={p.id === project?.id ? "open" : "folder"} />
            <span className="truncate">{p.name}</span>
            {p.pinned && <Icon name="pin" />}
          </button>
          {p.id === project?.id && !!chats.length && <div className="chat-list">
            {chat && <button disabled={!state?.available} onClick={() => setModal("newChat")}><Icon name="add" />{t.newChat}</button>}
            {filter && <button className="clear-filter" title={t.clearFilter} aria-label={t.clearFilter} onClick={() => filterBy(undefined)}>
              <span className="truncate">#{filter}</span><Icon name="close" />
            </button>}
            {chats.map(c => <button key={c.id} aria-current={c.id === chat?.id} onClick={() => select(p.id, c.id)}>
              <span className="truncate">{c.title}</span><LabelText values={tags.labels[c.id]} />
            </button>)}
          </div>}
        </div>)}
        {sidebarProjects.length < active.length && <button className="hidden-projects" onClick={() => setModal("sidebarSettings")}>
          {t.hiddenProjects} · {active.length - sidebarProjects.length}
        </button>}
      </nav>
      <div className="side-bottom">{preferences}</div>
    </aside>}
    <div className="surface" inert={open}>
      <header className="bar">
        {state && !firstRun && !visible && <button ref={toggle} className="square mobile-toggle" aria-label={t.sidebar}
          title={t.sidebar} aria-expanded="false" aria-controls="sidebar" onClick={toggleSidebar}><Icon name="sidebar" /></button>}
        <div className="crumbs">
          {!project ? <span className={!state || firstRun ? "brand" : ""}>{!state || firstRun ? "BrainCode" : t.home}</span> : <>
            <button aria-label={project.name} title={project.folder} onClick={() => select(project.id)}>
              <Icon name="folder" /><span className="truncate">{project.name}</span>
            </button>
            <Icon name="right" /><span className="truncate">{chat?.title ?? t.chats}</span>
          </>}
        </div>
        <div className="bar-tools">
          {host}
          {project && <>
            {state?.repository && <button className="square git-toggle" title={t.git} aria-label={t.git}
              aria-expanded={panelKind === "git"} onClick={() => togglePanel("git")}><Icon name="branch" /></button>}
            {wide && chat && activeChats.length > 1 && <button className="square split-open" title={t.split}
              aria-label={t.split} onClick={() => setModal("split")}><Icon name="split" /></button>}
            <button className="square file-toggle" title={t.files} aria-label={t.files}
              aria-expanded={panelKind === "files"} onClick={() => togglePanel("files")}>
              <Icon name="files" />
            </button>
            <button className="square terminal-toggle" title="Terminal" aria-label="Terminal"
              aria-expanded={terminal === project.id} onClick={() => setTerminal(terminal === project.id ? undefined : project.id)}>
              <Icon name="terminal" />
            </button>
            <button className="square workspace-refresh" title={t.refresh} aria-label={t.refresh} disabled={busy} onClick={() => run({ type: "load" })}>
              <Icon name="refresh" />
            </button>
            <details ref={menu} className="tools">
              <summary title={t.more} aria-label={t.more} className="square"><Icon name="more" /></summary>
              <div onClick={hideMenu}>
                {state?.repository && <button className="compact-git" aria-expanded={panelKind === "git"}
                  onClick={() => togglePanel("git")}><Icon name="branch" />{t.git}</button>}
                <button onClick={() => setModal(chat ? "rename" : "edit")}><Icon name="edit" />{chat ? t.rename : t.edit}</button>
                <button className="project-color" onClick={() => setModal("projectColor")}><Icon name="contrast" />{t.projectColor}</button>
                {!chat && <button onClick={() => run({ type: "pin", value: !project.pinned })}>
                  <Icon name="pin" />{project.pinned ? t.unpin : t.pin}
                </button>}
                <button onClick={() => run({ type: chat ? "archiveChat" : "archiveProject", value: true })}>
                  <Icon name="archive" />{t.archive}
                </button>
                {chat && <button className="edit-labels" onClick={() => setModal("labels")}><Icon name="tag" />{t.labels}</button>}
                <button className="compact-refresh" disabled={busy} onClick={() => run({ type: "load" })}>
                  <Icon name="refresh" />{t.refresh}
                </button>
                <button className="destructive" onClick={() => setModal(chat ? "delete" : "remove")}>
                  <Icon name="trash" />{chat ? t.delete : t.remove}
                </button>
              </div>
            </details>
          </>}
        </div>
      </header>
      <div className="workspace-content">
      <main id="content" tabIndex={-1} aria-busy={busy}>
        {!modal && alert}
        {!state && !error && <div className="loading">{t.loading}</div>}
        {firstRun && <section className="setup" aria-label={t.add}>
          <ProjectForm kind="add" text={t} state={state} run={run} inline busy={busy} />
        </section>}
        {!firstRun && !project && state && <div className="start">
          <section className="recent">
            <div className="row list-heading">
              <h1>{t.projects}</h1>
              <div className="start-actions">
                <button className="secondary" disabled={busy} onClick={() => setModal("add")}><Icon name="open" />{t.open}</button>
                <button className="primary" disabled={busy} onClick={() => setModal("createProject")}><Icon name="add" />{t.createProject}</button>
              </div>
            </div>
            {!active.length && <button onClick={() => setModal("archive")}><Icon name="archive" />{t.archives}</button>}
            {active.map(p => <button key={p.id} title={p.folder} onClick={() => select(p.id)}>
              <Icon name={p.pinned ? "pin" : "folder"} /><b className="truncate">{p.name}</b>
              <small className="truncate folder-path"><bdi dir="ltr">{p.folder}</bdi></small>
            </button>)}
          </section>
          {!!activeChats.length && <section className="recent">
            <div className="row list-heading">
              <h2>{t.chats}</h2>
              {activeChats.length > 6 && <button aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
                {showAll ? t.showLess : t.showAll}<Icon name="down" />
              </button>}
            </div>
            {(showAll ? activeChats : activeChats.slice(0, 6)).map(c => <button key={c.id} onClick={() => select(c.project, c.id)}>
              <Icon name="chat" /><span className="truncate">{c.title}</span>
              <small className="truncate">{activeNames.get(c.project)}</small>
            </button>)}
          </section>}
        </div>}
        {project && state && <div className="work">
          {!state.available && <div className="problem">{t.missing} <button onClick={() => setModal("edit")}>{t.edit}</button></div>}
          {chat ? <Split language={language} main={pane(state, true)} second={secondary && pane(secondary, false)}
            active={activePane ?? chat.id} activate={focus} close={() => { setSide(undefined); focus(undefined); }} /> : <section className="conversation-list">
            <div className="project-lead">
              <div><h1>{project.name}</h1><small>{project.folder}</small></div>
              {state.repository && <button className="git" title={t.git} onClick={() => togglePanel("git")}><Icon name="branch" />Git</button>}
            </div>
            <div className="row list-heading">
              <h2>{t.chats} <span>{chats.length}</span></h2>
              {addChat}
            </div>
            {!!projectChats.length && <div className="label-actions">
              {!!availableLabels.length && <select value={filter} aria-label={t.labels}
                onChange={e => filterBy({ project: project.id, value: e.target.value })}>
                <option value="">{t.allLabels}</option>
                {availableLabels.map(value => <option key={value} value={value}>#{value}</option>)}
              </select>}
              <button className="edit-labels" onClick={() => setModal("labels")}><Icon name="tag" />{t.labels}</button>
            </div>}
            {!chats.length && <p className="no-chats">{t.blank}</p>}
            {chats.map(c => <button key={c.id} onClick={() => select(project.id, c.id)}>
              <span className="truncate">{c.title}</span><LabelText values={tags.labels[c.id]} /><Icon name="right" />
            </button>)}
          </section>}
        </div>}
      </main>
      {project && state?.repository && panelKind === "git" && <GitPanel key={project.id + project.folder}
        project={project} language={language} close={() => setPanel(undefined)} />}
      {project && panelKind === "files" && <Files key={project.id + project.folder} project={project} language={language}
        close={() => setPanel(undefined)} attach={attach} />}
      </div>
      {project && terminal === project.id && <Suspense fallback={<small>{t.loading}</small>}>
        <TerminalPanel key={project.id} project={project} language={language} hide={() => setTerminal(undefined)}
          attach={attach} />
      </Suspense>}
      {firstRun && <footer className="setup-footer">{preferences}</footer>}
    </div>
    {modal && state && <Modal key={modal} text={t} title={modal === "archive" ? t.archives : t[modal]}
      close={() => { setModal(undefined); setError(undefined); }}>
      {alert}
      <fieldset disabled={busy}>
        {modal === "split" && <div className="matches split-picker">
          {activeChats.filter(c => c.id !== chat?.id).map(c =>
            <button key={c.id} onClick={() => openSide(c)}>
              <Icon name="chat" /><span className="truncate">{c.title}</span>
              <small className="truncate">{activeNames.get(c.project)}</small>
            </button>)}
        </div>}
        {modal === "sidebarSettings" && <SidebarSettings {...sidebar} language={language}
          empty={active.filter(p => !populated.has(p.id))} />}
        {modal === "labels" && <LabelEditor language={language} chats={projectChats} current={chat?.id} {...tags} />}
        {modal === "projectColor" && project && <div className="color-choices">
          {choices.map(color => <button key={color} data-accent={color} aria-pressed={accents[project.id] === color}
            onClick={() => markProject(project.id, color)}>
            <Icon name="folder" />{colors[color][language]}{accents[project.id] === color && <Icon name="check" />}
          </button>)}
          <button aria-pressed={!accents[project.id]} onClick={() => markProject(project.id)}>
            <Icon name="folder" />{t.reset}{!accents[project.id] && <Icon name="check" />}
          </button>
        </div>}
        {modal === "appearance" && <AppearanceForm language={language} {...appearance} />}
        {modal === "search" && <>
          <input type="search" maxLength={256} aria-label={t.find} placeholder={t.find} value={query} onChange={e => setQuery(e.target.value)} />
          <div className="matches">
            {!query.trim() && matches.length === 0 && <p>{t.noResults}</p>}
            {matches.map(result => <button key={result.key} onClick={() => select(result.project, result.chat)}>
              <Icon name={result.chat ? "chat" : "folder"} />
              <span className="truncate">{result.name}</span>
              <small className={result.chat ? "truncate" : "truncate folder-path"}>
                <bdi dir="ltr">{result.detail}</bdi>
              </small>
            </button>)}
            {query.trim() && <MessageMatches key={language + query} query={query.trim()} language={language}
              chats={activeChats} empty={!matches.length} onSelect={hit =>
                run({ type: "load" }, { project: hit.project, chat: hit.chat }, hit)
              } />}
          </div>
        </>}
        {(modal === "add" || modal === "createProject" || modal === "edit" || modal === "root") &&
          <ProjectForm text={t} project={project} kind={modal} state={state} run={run} />}
        {(modal === "newChat" || modal === "rename") && <form onSubmit={e => {
          e.preventDefault();
          void run({ type: modal, title: String(new FormData(e.currentTarget).get("title")) });
        }}>
          <label htmlFor="title">{t.title}</label>
          <input id="title" name="title" autoFocus required maxLength={100} defaultValue={modal === "rename" ? chat?.title : ""} />
          <div className="form-buttons"><button type="button" onClick={() => setModal(undefined)}>{t.cancel}</button><button className="primary">{modal === "rename" ? t.save : t.newChat}</button></div>
        </form>}
        {modal === "archive" && <>
          {!archived.length && !archivedChats.length && <small>{t.noArchive}</small>}
          {archived.map(p => <div key={p.id} className="row archived">
            <span>{p.name}</span>
            <button onClick={() => run({ type: "archiveProject", value: false }, { project: p.id, chat: null })}>{t.restore}</button>
          </div>)}
          {archivedChats.map(c => <div key={c.id} className="row archived">
            <span>{activeNames.get(c.project)} · {c.title}</span>
            <button onClick={() => run({ type: "archiveChat", value: false }, { project: c.project, chat: c.id })}>{t.restore}</button>
          </div>)}
        </>}
        {(modal === "remove" || modal === "delete") && <>
          <b>{modal === "remove" ? project?.name : chat?.title}</b>
          <p>{modal === "remove" ? t.removeWarning : t.deleteWarning}</p>
          {modal === "remove" && <small>{t.chats} · {state.chats.filter(c => c.project === project?.id).length}</small>}
          <div className="form-buttons">
            <button onClick={() => setModal(undefined)}>{t.cancel}</button>
            <button className="danger" onClick={() => run({ type: modal === "remove" ? "removeProject" : "removeChat" })}>{t[modal]}</button>
          </div>
        </>}
      </fieldset>
    </Modal>}
  </div>;
}


function MessageMatches({ query, language, chats, empty, onSelect }: {
  query: string; language: Language; chats: Chat[]; empty: boolean; onSelect: (hit: MessageHit) => void;
}) {
  const t = workspaceCopy[language];
  const [page, setPage] = useState<Awaited<ReturnType<typeof searchMessages>> | null>();
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchMessages(query, language, controller.signal).then(setPage).catch(() => {
        if (!controller.signal.aborted) setPage(null);
      });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, language]);
  if (page === undefined) return <p role="status">{t.loading}</p>;
  if (!page) return <p role="alert">{t.offline}</p>;
  if (!page.hits.length) return empty ? <p role="status">{t.noResults}</p> : null;
  return <>
    <h3>{t.messageResults}</h3>
    {page.hits.map(hit => <button key={hit.id} className="message-hit" onClick={() => onSelect(hit)}>
      <small className="truncate">{chats.find(c => c.id === hit.chat)?.title}</small>
      <span>{hit.before}<mark>{hit.matched}</mark>{hit.after}</span>
    </button>)}
    {page.more && <p>{t.limited}</p>}
  </>;
}
