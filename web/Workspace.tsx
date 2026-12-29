import { NewConversation } from "./NewConversation";
import { saveChoice, type Choice } from "./agents";
import { menuKeys } from "./ActionMenu";
import { useUpdates } from "./Updates";
import { Worktree, checkout } from "./Worktree";
import { SkillInventory } from "./Slash";
import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Language } from "./language";
import { post, searchMessages, type MessageHit, type Chat, browse, lastSelection, workspace, type Action, type Project, type Selection, type Snapshot } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";
import { AppearanceForm, useAppearance } from "./Appearance";
import { GitPanel } from "./GitPanel";
import { Files } from "./Files";
import { appendDraft, draftReady, emptyDraft, reloadDraft } from "./drafts";
import { Composer } from "./Composer";
import { LabelEditor, LabelText, labelChoices, useLabels } from "./Labels";
import { SidebarSettings, byActivity, useSidebarSettings, visibleProject } from "./SidebarSettings";
import { Split } from "./Split";
import { History } from "./History";
import { choices, colorKey, colors, projectColors, type Color } from "./projectColors";
import { Icon } from "./Icon";
import { Usage } from "./Usage";
import { Profiles } from "./Profiles";
import { Automation } from "./Automation";
import { InfoCard } from "./InfoCard";
import { ProjectBadge } from "./Badge";
import { Sidebar } from "./Sidebar";
import { visit, type Trail } from "./trail";
import { WindowControls } from "./WindowControls";
import "./workspace.css";

const TerminalPanel = lazy(() => import("./TerminalPanel"));

type Text = typeof workspaceCopy.en;
type Dialog = "moveChat" | "group" | "automation" | "child" | "split" | "usage" | "sidebarSettings" | "labels" | "projectColor" | "settings" | "add" | "edit" | "root" | "rename" | "archive" | "remove" | "delete" | "search" | "createProject";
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

type Run = (action: Action, selection?: Selection, target?: MessageHit, step?: number) => Promise<boolean>;

function MoveChat({ text, run, project, choices }: { text: Text; run: Run; project: Project; choices: Project[] }) {
  const key = "braincode.moveTargets";
  const [recent] = useState<number[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(saved) ? saved.filter(Number.isSafeInteger).slice(0, 8) : [];
    } catch { return []; }
  });
  const rank = (id: number) => recent.includes(id) ? recent.indexOf(id) : 8;
  const ordered = [...choices].sort((a,b) => rank(a.id) - rank(b.id) || b.id - a.id);
  const [id, choose] = useState(ordered[0]?.id);
  const target = choices.find(p => p.id === id);
  const same = project.folder === target?.folder;
  return <form onSubmit={async e => {
    e.preventDefault();
    const keep = !same && new FormData(e.currentTarget).get("folder") === "keep";
    if (!target || !await run({ type: "moveChat", destination: target.id, keep })) return;
    try { localStorage.setItem(key, JSON.stringify([id, ...recent.filter(n => n !== id)].slice(0, 8))); }
    catch { /* Destination history is optional. */ }
  }}>
    <label htmlFor="destination">{text.projectPicker}</label>
    <select id="destination" value={id} onChange={e => choose(Number(e.target.value))}>
      {ordered.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
    {same ? <p>{text.same}</p> : <div key={id}>
      <label className="sharing"><input type="radio" name="folder" value="keep" defaultChecked />{text.keep}</label>
      <small>{project.folder}</small>
      <label className="sharing"><input type="radio" name="folder" value="target" />{text.useTarget}</label>
      <small>{target?.folder}</small>
    </div>}
    <p>{text.noFiles}</p>
    <div className="form-buttons"><button className="primary" disabled={!target}>{text.move}</button></div>
  </form>;
}

function ProjectForm({ kind, state, project, text, run, inline = false, busy = false }: {
  kind: "group" | "root" | "add" | "edit" | "createProject"; state: Snapshot; project?: Project; text: Text; run: Run; inline?: boolean; busy?: boolean;
}) {
  const group = kind === "group";
  const editing = kind === "edit";
  const adding = kind === "add" || kind === "createProject";
  const nameId = inline ? "first-name" : "name";
  const suggested = state.projects.find(item => item.shared && !item.archived);
  const [customName, setName] = useState(editing ? project!.name : group ? "" : undefined);
  const [folder, setFolder] = useState(kind === "root" ? state.root ?? "" : editing ? project!.folder : group && project?.shared ? project.folder : suggested?.folder ?? "");
  useEffect(() => {
    if (!group || suggested) return;
    const controller = new AbortController();
    void post<{ vault: string | null }>("brain", { action: "status" }, controller.signal)
      .then(({ vault }) => { if (vault) setFolder(current => current || vault); })
      .catch(() => {});
    return () => controller.abort();
  }, [group, suggested]);
  const [existing, setExisting] = useState(kind !== "createProject");
  const [shared, setShared] = useState(editing ? project!.shared : group);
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
      <label htmlFor={nameId}>{group ? text.groupName : text.name}</label>
      <input id={nameId} required maxLength={100} value={name} onChange={e => setName(e.target.value)} />
    </>}
    {!existing && <small>{text.rootLabel} · {state.root ?? text.managed}</small>}
    {group && <small>{text.badge}</small>}
    {!group && kind !== "root" && existing && <label className="sharing">
      <input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} />{text.shared}
    </label>}
    <div className="form-buttons">
      {kind === "root" && <button type="button" onClick={() => setFolder("")}>{text.reset}</button>}
      <button className="primary" disabled={busy}>{group ? text.createGroup : adding ? (existing ? text.add : text.create) : text.save}</button>
    </div>
  </form>;
}

function Modal({ title, children, close, text, locked }: {
  locked: boolean;
  title: string; children: ReactNode; close: () => void; text: Text;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("input:not([type=checkbox])")?.focus();
    return () => dialog.close();
  }, []);
  return <dialog className="workspace-dialog" ref={ref} aria-labelledby="modal-title" onCancel={event => { event.preventDefault(); if (!locked) close(); }}>
    <div className="row">
      <h2 id="modal-title">{title}</h2>
      <button className="square" aria-label={text.close} disabled={locked} onClick={close}><Icon name="close" /></button>
    </div>
    {children}
  </dialog>;
}

function checkDraft(action: Action, chat: number | null | undefined) {
  if (chat && (action.type === "moveChat" || (action.type === "archiveChat" && action.value)) && !draftReady(chat)) {
    throw new Error("unsavedDraft");
  }
}

function failure(error: unknown, t: Text) {
  const key = error instanceof Error ? error.message : "";
  if (key === "worktree") return t.worktree;
  if (key === "linkedChat") return t.linked;
  if (key === "unsavedDraft") return t.unsavedDraft;
  if (key === "pendingDrafts") return t.pendingDrafts;
  if (key === "terminalOpen") return t.terminalOpen;
  if (key === "running") return t.running;
  if (key === "newerDatabase" || key === "backupFailed" || key === "upgradeFailed") return t[key];
  if (key === "folder") return t.folderError;
  if (key === "invalid" || key === "storage" || key === "duplicate" || key === "stale" || key === "forbidden") return t[key];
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
  const updates = useUpdates(language);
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
  const [recalled, setRecalled] = useState<Record<number, number>>({});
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
  const [info, setInfo] = useState(() => matchMedia("(min-width: 1240px)").matches);
  const [trail, setTrail] = useState<Trail>({ items: [], at: -1 });
  const [creating, setCreating] = useState<number>();
  const [firstSend, setFirstSend] = useState<number>();
  const starting = useRef<Choice>(undefined);
  const [ticks, tick] = useState(0);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState<MessageHit>();
  const [showAll, setShowAll] = useState(false);
  const drawer = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const restoreToggle = useRef(false);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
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
  const chat = state?.chats.find(c => c.id === state.chat);
  const root = state?.projects.find(p => p.id === state.project);
  const project = root && chat?.folder ? { ...root, folder: chat.folder, chat: chat.id } : root;
  const panelKind = panel && panel.project === project?.id ? panel.kind : undefined;
  const infoShown = info && !panelKind;
  const lastPanel = useRef<"git" | "files">("files");
  function showPanel(kind?: "git" | "files") {
    if (kind) lastPanel.current = kind;
    setPanel(project && kind ? { project: project.id, kind } : undefined);
  }
  const secondary = wide && !panelKind && side?.chat && side.chat !== chat?.id ? side : undefined;
  const activePane = secondary?.chat === focused && focused ? focused : chat?.id;
  const sameFolder = secondary?.project === project?.id &&
    secondary?.chats.find(c => c.id === activePane)?.folder === chat?.folder;
  const attachmentChat = activePane === chat?.id || sameFolder ? activePane : undefined;
  const current = { project: project?.id ?? null, chat: chat?.id ?? null };

  const run: Run = async (action, selection = current, target, step) => {
    if (busy) return false;
    setBusy(true);
    setError(undefined);
    try {
      checkDraft(action, selection.chat);
      const data = await workspace(action, selection, state?.revision);
      if (action.type === "recall" && data.chat) {
        const id = data.chat;
        await reloadDraft(id);
        setRecalled(previous => ({ ...previous, [id]: data.revision }));
      }
      if (action.type === "newChat" && action.first && data.chat && starting.current) {
        saveChoice(data.chat, starting.current);
        if (!data.messages.length) setFirstSend(data.chat);
      } else if (action.type === "load" && data.chat !== firstSend) setFirstSend(undefined);
      setCreating(previous => !data.chat && data.project === previous ? previous : undefined);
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
      setTrail(previous => visit(previous, data, step));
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
  async function batch(items: Chat[], action: Action) {
    const errors = new Map<number, string>();
    let revision = state?.revision;
    setBusy(true);
    setError(undefined);
    try {
      for (const item of items) {
        try {
          checkDraft(action, item.id);
          const next = await workspace(action, { project: item.project, chat: item.id }, revision);
          revision = next.revision;
        } catch (error) {
          errors.set(item.id, failure(error, t));
        }
      }
      const next = await workspace({ type: "load" }, current);
      update(next);
      setSide(previous => previous && stillOpen(previous, next) ? shareMetadata(previous, next) : undefined);
    } catch { setError(new Error("offline")); }
    finally { setBusy(false); }
    return errors;
  }
  async function openSide(next: Chat) {
    setBusy(true);
    try {
      const data = await workspace({ type: "load" }, { project: next.project, chat: next.id });
      if (!data.chat || !state || !stillOpen(state, data)) throw new Error("stale");
      setPanel(undefined);
      setInfo(false);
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

  const refreshIdle = () => {
    if (state && !busy && !modal && !error && !open && !document.querySelector("dialog[open]")) void run({ type: "load" });
  };
  const refreshOnFocus = useEffectEvent(refreshIdle);
  useEffect(() => {
    const initial = lastSelection();
    if (!initial.chat && initial.project && sessionStorage.getItem("braincode.composing") === String(initial.project)) setCreating(initial.project);
    void run({ type: "load" }, initial);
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
      } else if (infoShown && !document.querySelector(":popover-open")) {
        setInfo(false);
      }
    }
    if (event.altKey && !event.ctrlKey && !event.shiftKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
      event.preventDefault();
      travel(event.key === "ArrowLeft" ? -1 : 1);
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
    const roomy = matchMedia("(min-width: 1240px)");
    const resizeInfo = () => setInfo(roomy.matches);
    roomy.addEventListener("change", resizeInfo);
    const click = (e: Event) => {
      const element = e.target as Element;
      if (!menu.current?.contains(element)) hideMenu();
      if (!roomy.matches && element.closest && !element.closest(".info-card, .info-toggle")) setInfo(false);
    };
    const keydown = (e: KeyboardEvent) => shortcut(e);
    media.addEventListener("change", resize);
    window.addEventListener("keydown", keydown);
    document.addEventListener("pointerdown", click);
    document.addEventListener("focusin", click);
    return () => {
      wideScreen.removeEventListener("change", resizeDeck);
      roomy.removeEventListener("change", resizeInfo);
      media.removeEventListener("change", resize);
      window.removeEventListener("keydown", keydown);
      document.removeEventListener("pointerdown", click);
      document.removeEventListener("focusin", click);
    };
  }, []);
  useLayoutEffect(() => {
    if (!restoreToggle.current) return;
    restoreToggle.current = false;
    const control = visible ? drawer.current?.querySelector<HTMLButtonElement>(".side-toggle") : toggle.current;
    control?.focus();
  }, [visible]);
  const select = (project: number | null, chat: number | null = null) => {
    sessionStorage.removeItem("braincode.composing");
    setCreating(undefined);
    return run({ type: "load" }, { project, chat });
  };
  function travel(step: number) {
    const next = trail.items[trail.at + step];
    if (next && !busy) void run({ type: "load" }, next, undefined, step);
  }
  const refresh = () => { tick(ticks + 1); void run({ type: "load" }); };
  function newChat(id?: number) {
    const destination = id ?? project?.id ?? sidebarProjects[0]?.id ?? active[0]?.id;
    if (!destination) return;
    void select(destination).then(ok => {
      if (ok) {
        setCreating(destination);
        sessionStorage.setItem("braincode.composing", String(destination));
      }
    });
  }
  const active = state?.projects.filter(p => !p.archived) ?? [];

  const archived = state?.projects.filter(p => p.archived) ?? [];
  const activeNames = new Map(active.map(p => [p.id, p.name]));
  const archivedChats = state?.chats.filter(c => c.archived && activeNames.has(c.project)) ?? [];
  const activeChats = state?.chats.filter(c => !c.archived && activeNames.has(c.project)) ?? [];
  if (sidebar.settings.recent) activeChats.sort(byActivity);
  activeChats.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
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
  const addChat = <button className="primary" disabled={!state?.available || busy} onClick={() => newChat()}>
    <Icon name="add" />{t.newChat}
  </button>;

  function pane(view: Snapshot, primary: boolean) {
    const conversation = view.chats.find(item => item.id === view.chat)!;
    const owner = view.projects.find(item => item.id === view.project)!;
    const folder = conversation.folder ?? owner.folder;
    const id = conversation.id;
    return {
      id, name: owner.name + " / " + conversation.title,
      content: <>
        {!primary && !view.available && <div className="problem">{t.missing}</div>}
        <History boundaries={view.boundaries} chat={conversation} messages={view.messages} language={language} clock={clock}
          busy={busy} revision={view.revision} act={action => {
            if (action.type === "recall" && !emptyDraft(id)) {
              setError(new Error("pendingDrafts"));
              return;
            }
            void run(action, { project: owner.id, chat: id });
          }}
          highlight={primary ? highlight : undefined} />
        <Composer firstSend={firstSend === id} consumed={() => setFirstSend(undefined)} actions={primary ? actions : undefined} key={JSON.stringify([id, folder, recalled[id]])} state={view} folder={folder} language={language} modifier={modifier} busy={busy}
          visit={chat => void run({ type: "load" }, { project: owner.id, chat })}
          save={body => primary ? run({ type: "message", body }) : saveSide(view, body)}
          refresh={data => receive(data, id)} />
      </>,
    };
  }

  const attach = attachmentChat ? (value: string) => {
    if (!appendDraft(attachmentChat, value)) setError(new Error("invalid"));
  } : undefined;
  return <div className={firstRun ? "workspace first-run" : "workspace"}>
    {!open && <a className="skip" href="#content" onClick={event => {
      event.preventDefault();
      document.getElementById("content")?.focus();
    }}>{t.jump}</a>}
    {open && <button className="backdrop" tabIndex={-1} aria-label={t.close} onClick={toggleSidebar} />}
    {state && !firstRun && <Sidebar ref={drawer} language={language} visible={visible} compact={compact} busy={busy}
      rendered={JSON.stringify([state, secondary].flatMap(view => {
        const last = view?.messages.at(-1);
        return view?.chat && last?.status && last.status !== "running" ? [[view.chat, last.id]] : [];
      }))}
      modifier={modifier} projects={sidebarProjects} hidden={active.length - sidebarProjects.length} chats={activeChats}
      current={{ project: project?.id, chat: chat?.id }} filter={filter} clearFilter={() => filterBy(undefined)}
      accents={accents} labels={tags.labels} travel={travel} newChat={newChat} refresh={refresh} sync={refreshIdle} toggle={toggleSidebar}
      canGo={{ back: trail.at > 0, forward: trail.at < trail.items.length - 1 }} select={select}
      show={dialog => dialog === "search" ? showSearch() : setModal(dialog)} />}
    <div className="surface" inert={open}>
      <header className="bar" data-tauri-drag-region="deep">
        {!visible && <WindowControls language={language} />}
        {state && !firstRun && !visible && <button ref={toggle} className="square mobile-toggle" aria-label={t.sidebar}
          title={t.sidebar} aria-expanded="false" aria-controls="sidebar" onClick={toggleSidebar}><Icon name="sidebar" /></button>}
        <div className="crumbs">
          {!project ? <span className={!state || firstRun ? "brand" : ""}>{!state || firstRun ? <><img src="/braincode.png" alt="" />BrainCode</> : t.home}</span> : <>
            <button aria-label={project.name} title={project.folder} onClick={() => select(project.id)}>
              <ProjectBadge id={project.id} name={project.name} color={accents[project.id]} /><span className="truncate">{project.name}</span>
            </button>
            <Icon name="right" /><span className="truncate" title={chat?.title}>{chat?.title ?? (creating === project.id ? t.newChat : t.chats)}</span>
            {chat?.folder && <span className="truncate" title={chat.folder}><Icon name="branch" /> {chat.folder.split(/[\\/]/).at(-1)}</span>}
            <details onKeyDown={menuKeys} ref={menu} className="tools">
              <summary title={t.more} aria-label={t.more} className="square"><Icon name="more" /></summary>
              <div>
                <div ref={setActions} className="action-list" />
                {creating !== project.id && <div onClick={hideMenu}>
                <button onClick={() => setModal(chat ? "rename" : "edit")}><Icon name="edit" />{chat ? t.rename : t.edit}</button>
                {chat && !chat.parent && active.length > 1 && <button onClick={() => setModal("moveChat")}><Icon name="folder" />{t.moveChat}</button>}
                {chat && !chat.parent && <button onClick={() => setModal("child")}><Icon name="add" />{t.child}</button>}
                {wide && chat && activeChats.length > 1 && <button className="split-open" onClick={() => setModal("split")}>
                  <Icon name="split" />{t.split}</button>}
                <button className="project-color" onClick={() => setModal("projectColor")}><Icon name="contrast" />{t.projectColor}</button>
                {!chat && <button onClick={() => run({ type: "pin", value: !project.pinned })}>
                  <Icon name="pin" />{project.pinned ? t.unpin : t.pin}
                </button>}
                <button onClick={() => run({ type: chat ? "archiveChat" : "archiveProject", value: true })}>
                  <Icon name="archive" />{t.archive}
                </button>
                {chat && <button className="edit-labels" onClick={() => setModal("labels")}><Icon name="tag" />{t.labels}</button>}
                <button className="destructive" onClick={() => setModal(chat ? "delete" : "remove")}>
                  <Icon name="trash" />{chat ? t.delete : t.remove}
                </button>
                </div>}
              </div>
            </details>
          </>}
        </div>
        <div className="bar-tools">
          {!state || firstRun ? host : <>
            <button className="square info-toggle" title={t.info} aria-label={t.info} aria-expanded={infoShown}
              onClick={() => { setInfo(!infoShown); setPanel(undefined); }}><Icon name="info" /></button>
            {project && <>
              <button className="square terminal-toggle" title={t.terminalPanel} aria-label={t.terminalPanel}
                aria-expanded={terminal === project.id} onClick={() => setTerminal(terminal === project.id ? undefined : project.id)}>
                <Icon name="panelBottom" /></button>
              <button className="square panel-toggle" title={t.sidePanel} aria-label={t.sidePanel} aria-expanded={!!panelKind}
                onClick={() => showPanel(panelKind ? undefined : state.repository ? lastPanel.current : "files")}><Icon name="panelRight" /></button>
            </>}
          </>}
        </div>
      </header>
      {updates.notice}
      <div className="workspace-content">
      <div className="stage">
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
          {!state.available && <div className="problem">{t.missing} {!chat?.folder && <button onClick={() => setModal("edit")}>{t.edit}</button>}</div>}
          {chat ? <Split language={language} main={pane(state, true)} second={secondary && pane(secondary, false)}
            active={activePane ?? chat.id} activate={focus} close={() => { setSide(undefined); focus(undefined); }} /> : creating === project.id ?
            <NewConversation key={project.id} actions={actions} projects={active} select={newChat} project={project} language={language} modifier={modifier} busy={busy || !state.available}
              start={async (action, choice) => {
                starting.current = choice;
                try {
                  const ok = await run(action);
                  if (ok) sessionStorage.removeItem("braincode.composing");
                  return ok;
                } finally { starting.current = undefined; }
              }} /> : <section className="conversation-list">
            <div className="project-lead">
              <div><h1>{project.name}</h1><small className="truncate" title={project.folder}>{project.folder}</small></div>
              {state.repository && <button className="git" title={t.git} onClick={() => showPanel("git")}><Icon name="branch" />Git</button>}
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
              {c.pinned && <Icon name="pin" />}<span className="truncate">{c.title}</span><LabelText values={tags.labels[c.id]} /><Icon name="right" />
            </button>)}
          </section>}
        </div>}
      </main>
      {infoShown && state && !firstRun && <InfoCard key={project?.folder} language={language} host={host} project={project}
        repository={state.repository} editor={state.editor} stamp={[ticks, state.messages.length, state.messages.at(-1)?.status].join()}
        openGit={() => showPanel("git")} />}
      </div>
      {project && state && panelKind && <div className="side-panel">
        <div className="panel-tabs">
          <button aria-pressed={panelKind === "files"} onClick={() => showPanel("files")}><Icon name="files" />{t.files}</button>
          {state.repository && <button aria-pressed={panelKind === "git"} onClick={() => showPanel("git")}><Icon name="branch" />Git</button>}
          <button className="square" title={t.close} aria-label={t.close} onClick={() => showPanel()}><Icon name="close" /></button>
        </div>
        {panelKind === "git" && state.repository
          ? <GitPanel key={project.id + project.folder} project={project} language={language} changed={() => tick(n => n + 1)} />
          : <Files key={project.id + project.folder} project={project} language={language} attach={attach} editor={state.editor} />}
      </div>}
      </div>
      {project && terminal === project.id && <Suspense fallback={<small>{t.loading}</small>}>
        <TerminalPanel key={project.id + project.folder} project={project} language={language} hide={() => setTerminal(undefined)}
          attach={attach} />
      </Suspense>}
      {firstRun && <footer className="setup-footer">
        <button onClick={() => setModal("settings")}><Icon name="gear" />{t.settings}</button>
        {languageControl}
      </footer>}
    </div>
    {modal && state && <Modal key={modal} text={t} title={modal === "archive" ? t.archives : t[modal]}
      locked={updates.installing || busy} close={() => { setModal(undefined); setError(undefined); }}>
      {alert}
      <fieldset disabled={busy || updates.installing}>
        {modal === "moveChat" && project && chat && <MoveChat text={t} run={run} project={project} choices={active.filter(p => p.id !== project.id)} />}
        {modal === "split" && <div className="matches split-picker">
          {activeChats.filter(c => c.id !== chat?.id).map(c =>
            <button key={c.id} onClick={() => openSide(c)}>
              <Icon name="chat" /><span className="truncate">{c.title}</span>
              <small className="truncate">{activeNames.get(c.project)}</small>
            </button>)}
        </div>}
        {modal === "sidebarSettings" && <SidebarSettings {...sidebar} language={language}
          empty={active.filter(p => !populated.has(p.id))} />}
        {modal === "usage" && <Usage language={language} chat={chat?.id} />}
        {modal === "automation" && <Automation language={language} projects={active} chats={activeChats}
          current={{ project: project?.id, chat: chat?.id }} open={(project, chat) => void select(project, chat)} />}
        {modal === "labels" && <LabelEditor projects={active} apply={batch} language={language} project={state.project} allChats={activeChats} current={chat?.id} {...tags} />}
        {modal === "projectColor" && project && <div className="color-choices">
          {choices.map(color => <button key={color} data-accent={color} aria-pressed={accents[project.id] === color}
            onClick={() => markProject(project.id, color)}>
            <Icon name="folder" />{colors[color][language]}{accents[project.id] === color && <Icon name="check" />}
          </button>)}
          <button aria-pressed={!accents[project.id]} onClick={() => markProject(project.id)}>
            <Icon name="folder" />{t.reset}{!accents[project.id] && <Icon name="check" />}
          </button>
        </div>}
        {modal === "settings" && <div className="settings-form">
          {languageControl}
          {updates.settings}
          <Profiles language={language} projects={active} />
          {project && <SkillInventory key={project.id + project.folder} project={project} language={language} />}
          <AppearanceForm language={language} {...appearance} />
          <button className="secondary" onClick={() => setModal("root")}><Icon name="folder" />{t.root}</button>
          {!firstRun && <button className="secondary" onClick={() => setModal("sidebarSettings")}><Icon name="sliders" />{t.sidebarSettings}</button>}
        </div>}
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
        {(modal === "group" || modal === "add" || modal === "createProject" || modal === "edit" || modal === "root") &&
          <ProjectForm text={t} project={root} kind={modal} state={state} run={run} />}
        {(modal === "child" || modal === "rename") && <form onSubmit={e => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const title = String(form.get("title"));
          if (modal === "child" && chat) {
            void run({ type: "newChat", parent: chat.id, title, checkout: checkout(form) });
            return;
          }
          if (modal === "rename") void run({ type: modal, title });
        }}>
          <label htmlFor="title">{t.title}</label>
          <input id="title" name="title" autoFocus required maxLength={100} defaultValue={modal === "rename" ? chat?.title : ""} />
          {modal === "child" && root && <><small>{t.childHint}</small><Worktree project={root} language={language} /></>}
          <div className="form-buttons"><button type="button" onClick={() => setModal(undefined)}>{t.cancel}</button><button className="primary" disabled={busy}>{modal === "rename" ? t.save : t.child}</button></div>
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
