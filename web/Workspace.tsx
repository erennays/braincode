import { Conversation, useInbox } from "./useInbox";
import { useWorkspaceState, standalone, stillOpen, shareMetadata } from "./standalone";
import { ActionForm } from "./ProjectActions";
import { Snooze } from "./Snooze";
import { NewConversation } from "./NewConversation";
import { saveChoice, type Choice } from "./agents";
import { menuKeys, PanelBridge } from "./ActionMenu";
import type { Reviewer } from "./Brain";
import { ChatActions, ContextMenu, type ChatCommand, type MenuPoint } from "./ChatMenu";
import { settings, type Section, type Setting } from "./settingsIndex";
// Not lazy: a chunk that arrives late would lose the first letters typed after the shortcut.
import { Palette, sources, type Source, type Command } from "./Palette";
import { FindBar } from "./FindBar";
import { actionKey, shortcutNames, shortcutOf, withKeys } from "./shortcuts";
import { Modal, MoveChat, ProjectForm, type Run } from "./Dialogs";
import { sideChat, surfaceOf, type Surface, type Tab } from "./panels";
import { SidePanel, surfaceNames, type Reasons } from "./SidePanel";
import { usePanel } from "./usePanel";
import { recentSearches } from "./recentSearches";
import { useUpdates } from "./Updates";
import { Worktree, checkout } from "./Worktree";
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Language } from "./language";
import { openEditor, post, type ProjectAction, type MessageHit, type Chat, lastSelection, workspace, type Action, type Selection, type Snapshot } from "./workspaceApi";
import { workspaceCopy, failure } from "./workspaceCopy";
import { useAppearance } from "./Appearance";
import { appendDraft, draftReady, emptyDraft, reloadDraft } from "./drafts";
import { briefFailure, shorten, wantsTitle } from "./brief";
import { Download } from "./CloneStatus";
import { Welcome } from "./Welcome";
import { Composer } from "./Composer";
import { LabelEditor, LabelText, labelChoices, useLabels } from "./Labels";
import { byActivity, useSidebarSettings, visibleProject } from "./SidebarSettings";
import { Split } from "./Split";
import { History } from "./History";
import { choices, colorKey, colors, projectColors, type Color } from "./projectColors";
import { readDevice, writeDevice } from "./device";
import { Icon } from "./Icon";
import { InfoCard } from "./InfoCard";
import { chosenEditor, editorName, openIn } from "./editors";
import { ProjectBadge } from "./Badge";
import { retainedFilter } from "./pickerProjects";
import { put, Sidebar } from "./Sidebar";
import { visit, type Trail } from "./trail";
import { isDesktop, WindowControls } from "./WindowControls";
import "./workspace.css";
const Usage = lazy(async () => ({ default: (await import("./lazy")).Usage }));
const TerminalPanel = lazy(() => import("./TerminalPanel"));
const Files = lazy(async () => ({ default: (await import("./lazy")).Files }));
const GitPanel = lazy(async () => ({ default: (await import("./lazy")).GitPanel }));
const PullPanel = lazy(async () => ({ default: (await import("./lazy")).PullPanel }));
const Settings = lazy(async () => ({ default: (await import("./lazy")).Settings }));
const BrainPanel = lazy(async () => ({ default: (await import("./lazy")).BrainPanel }));

type Dialog = "sideChat" | "moveChat" | "group" | "child" | "split" | "usage" | "labels" | "projectColor" | "settings" | "add" | "edit" | "rename" | "remove" | "delete" | "createProject" | "action" | "snooze";
function checkDraft(action: Action, chat: number | null | undefined) {
  if (chat && (action.type === "moveChat" || (action.type === "archiveChat" && action.value)) && !draftReady(chat)) {
    throw new Error("unsavedDraft");
  }
}

export function Workspace({ language, host, languageControl }: {
  language: Language; host: (devices: () => void, folder?: string) => ReactNode; languageControl: ReactNode;
}) {
  const t = workspaceCopy[language];
  const [recent, setRecent] = useState(() => recentSearches(readDevice("recentSearches")));
  const [initial, setInitial] = useState("");
  function remember(query?: string) {
    const next = query ? recentSearches(recent, query) : [];
    setRecent(next);
    writeDevice("recentSearches", next);
  }
  const appearance = useAppearance();
  const tags = useLabels();
  const sidebar = useSidebarSettings();
  const [only, setOnly] = useState(() => {
    const saved = readDevice("projectFilter");
    return typeof saved === "number" && Number.isSafeInteger(saved) ? saved : undefined;
  });
  function filterProject(id?: number) {
    setOnly(id);
    writeDevice("projectFilter", id ?? null);
  }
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
  const [state, update] = useWorkspaceState(t.standalone);
  const [recalled, setRecalled] = useState<Record<number, number>>({});
  const [side, setSide] = useState<Snapshot>();
  const [focused, focus] = useState<number>();
  const [wide, setWide] = useState(() => matchMedia("(min-width: 1050px)").matches);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error>();
  const [modal, setModal] = useState<Dialog>();
  const [section, aimSettings] = useState<{ section?: Section; setting?: Setting }>({});
  const [palette, showPalette] = useState<"all" | "files" | "projects" | "sources">();
  /** Counts requests to search the open conversation. Zero closes the bar. */
  const [asks, ask] = useState(0);
  const [fileTarget, openFile] = useState<{ path: string }>();
  const [open, setOpen] = useState(false);
  const [compact, setCompact] = useState(() => matchMedia("(max-width: 800px)").matches);
  const [terminal, setTerminal] = useState<number>();
  const [collapsed, setCollapsed] = useState(() => readDevice("sidebarCollapsed") === true);
  /** The card stays open while the conversation has room for it. Otherwise it only peeks over the messages. */
  const [info, setInfo] = useState(() => readDevice("info") !== false);
  const [peek, setPeek] = useState(false);
  const [roomy, setRoomy] = useState(false);
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const [split, setSplit] = useState(false);
  const [target, aim] = useState<number>();
  const [menuPoint, setMenuPoint] = useState<MenuPoint>();
  const [agentSlot, setAgentSlot] = useState<HTMLElement | null>(null);
  const [reviewer, setReviewer] = useState<Reviewer>();
  const [cardSlot, setCardSlot] = useState<HTMLElement | null>(null);
  const [gitRequest, requestGit] = useState<{ mode: "changes" | "commit" | "both" }>();
  const [pullRequest, createPull] = useState<{ repo: string; project: number; folder: string }>();
  /** Counts closed dialogs, because Settings can change what an open panel shows. */
  const [settled, settle] = useState(0);
  const [editing, editAction] = useState<ProjectAction>();
  const [launched, launch] = useState(0);
  const [editorChoice, setEditorChoice] = useState(() => readDevice("editor"));
  const [trail, setTrail] = useState<Trail>({ items: [], at: -1 });
  const [creating, setCreating] = useState<number>();
  const [firstSend, setFirstSend] = useState<number>();
  const starting = useRef<Choice>(undefined);
  const [ticks, tick] = useState(0);
  const [naming, setNaming] = useState<"quiet" | "shown">();
  const [nameProblem, nameFailed] = useState<string>();
  const named = useRef(new Set<number>());
  const [highlight, setHighlight] = useState<MessageHit>();
  const [showAll, setShowAll] = useState(false);
  const drawer = useRef<HTMLElement>(null);
  const restoreToggle = useRef(false);
  const [actions, setActions] = useState<HTMLDivElement | null>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  const firstRun = state?.projects.length === 0;
  const visible = !!state && !firstRun && (compact ? open : !collapsed);
  const hideMenu = () => { if (menu.current) menu.current.open = false; };
  const [source, setSource] = useState<Source>();
  const addProject = () => showPalette("sources");
  const closeModal = () => { setSource(undefined); if (modal === "settings") settle(settled + 1); setModal(undefined); aim(undefined); };
  const openSettings = (at?: Section) => { aimSettings({ section: at }); setModal("settings"); };
  const hostMenu = host(() => openSettings("phone"));
  const updates = useUpdates(language, visible && !compact);
  const showSearch = (text = "") => { if (!busy) { setInitial(text); showPalette("all"); } };
  const toggleSidebar = () => {
    restoreToggle.current = true;
    if (compact) setOpen(!open);
    else {
      setCollapsed(!collapsed);
      writeDevice("sidebarCollapsed", !collapsed);
    }
  };
  const chat = state?.chats.find(c => c.id === state.chat);
  const root = state?.projects.find(p => p.id === state.project);
  const project = root && chat?.folder ? { ...root, folder: chat.folder, chat: chat.id } : root;
  const hasFolder = project?.id !== standalone || !!chat;
  const panel = usePanel(chat ? String(chat.id) : root && "p" + root.id);
  const editor = chosenEditor(state?.editors ?? [], editorChoice);
  const chooseEditor = (id: string) => { setEditorChoice(id); writeDevice("editor", id); };
  const infoShown = roomy ? info : peek;
  function showInfo(shown: boolean) {
    if (!roomy) return setPeek(shown);
    setInfo(shown);
    writeDevice("info", shown);
  }
  /** One terminal view at a time: a panel tab takes it from the drawer. */
  const drawerOpen = !!project && hasFolder && terminal === project.id && !panel.tabs.includes("terminal");
  const beside = sideChat(panel.open ? panel.active : undefined);
  const secondary = split && wide && !panel.open && side?.chat && side.chat !== chat?.id ? side : undefined;
  const activePane = secondary?.chat === focused && focused ? focused : chat?.id;
  const sameFolder = secondary?.project === project?.id &&
    secondary?.chats.find(c => c.id === activePane)?.folder === chat?.folder;
  const attachmentChat = activePane === chat?.id || sameFolder ? activePane : undefined;
  const current = { project: project?.id ?? null, chat: chat?.id ?? null };
  const run: Run = async (action, selection = current, target, step, created) => {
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
      if (only !== retainedFilter(only, data.projects, state && (action.type === "load" && selection !== current || action.type === "newChat") ? data.project : null)) filterProject();
      if (action.type === "add") { filterProject(); if (data.project) created?.(data.project); }
      update(data);
      forget(data);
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
      if (action.type === "removeChat" || action.type === "removeProject") forgetLabels(data);
      if (action.type === "removeProject" && project && accents[project.id]) markProject(project.id);
      setHighlight(target);
      setTrail(previous => visit(previous, data, step));
      setOpen(false);
      if (modal !== "settings" || action.type === "load") closeModal();
      try { localStorage.setItem("braincode.selection", JSON.stringify({ project: data.project, chat: data.chat })); }
      catch { /* Selection remains available for this session. */ }
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error());
      return false;
    } finally { setBusy(false); }
  };
  const inbox = useInbox(language, () => { setOpen(false); setPeek(false); }, run);
  function forget(data: Snapshot) {
    panel.prune(new Set(data.chats.map(item => item.id)), new Set(data.projects.map(item => item.id)));
  }
  function forgetLabels(data: Snapshot) {
    const remaining = new Set(data.chats.map(item => item.id));
    tags.save(Object.fromEntries(Object.entries(tags.labels).filter(([id]) => remaining.has(Number(id)))));
  }
  /** Changes another conversation without leaving the open one. */
  async function elsewhere(target: Selection, action: Action) {
    if (busy) return false;
    setBusy(true);
    setError(undefined);
    try {
      if (target.chat) checkDraft(action, target.chat);
      await workspace(action, target, state?.revision);
      const next = await workspace({ type: "load" }, current);
      update(next);
      setSide(previous => previous && stillOpen(previous, next) ? shareMetadata(previous, next) : undefined);
      forget(next);
      if (action.type === "removeChat") forgetLabels(next);
      if (modal !== "settings") closeModal();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error());
      return false;
    } finally { setBusy(false); }
  }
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
  async function openSide(next: Pick<Chat, "id" | "project">, place: "panel" | "split") {
    setBusy(true);
    try {
      const data = await workspace({ type: "load" }, { project: next.project, chat: next.id });
      if (!data.chat || !state || !stillOpen(state, data)) throw new Error("stale");
      setSide(data);
      setSplit(place === "split");
      if (place === "panel") panel.show("side:" + next.id);
      else {
        focus(next.id);
        if (panel.open) panel.hide();
      }
      closeModal();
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

  const loadBeside = useEffectEvent((id: number) => {
    const next = state?.chats.find(item => item.id === id && !item.archived);
    if (!state || !next || id === state.chat) return panel.close("side:" + id);
    workspace({ type: "load" }, { project: next.project, chat: id }).then(data => {
      setSplit(false);
      setSide(data);
    }).catch(() => setError(new Error("offline")));
  });
  const loaded = !!state;
  useEffect(() => {
    if (beside && loaded) loadBeside(beside);
  }, [beside, chat?.id, loaded]);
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
    window.addEventListener("braincode-show", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("braincode-show", refresh);
    };
  }, []);
  const shortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || !state || (firstRun && !["palette", "newChat", "standalone"].includes(String(shortcutOf(event)))) || modal || palette || document.querySelector("dialog[open]")) return;
    if (event.key === "Escape") {
      if (menu.current?.open) {
        hideMenu();
        menu.current.querySelector("summary")?.focus();
      } else if (open) {
        toggleSidebar();
      } else if (document.querySelector(":popover-open")) return;
      else if (inbox.active) inbox.back();
      else if (panel.maximized) panel.maximize(false);
      else if (infoShown && !roomy) setPeek(false);
    }
    const name = shortcutOf(event);
    if (name === undefined || (typeof name === "number" && !isDesktop())) return;
    // The browser keeps its own search where there is no conversation to search.
    if ((name === "find" && !chat) || (name === "file" && (!project || !hasFolder))) return;
    if ((name === "previous" || name === "next") && event.target instanceof HTMLSelectElement) return;
    if (name === "save") return;
    event.preventDefault();
    if (event.repeat && !["previous", "next", "back", "forward"].includes(String(name))) return;
    if (typeof name === "number") return void sidebarChats()[name - 1]?.click();
    if (Object.hasOwn(commands, name)) commands[name as keyof typeof commands]();
    else paletteCommands().find(item => item.id === name)?.run();
  });
  useEffect(() => {
    const wideScreen = matchMedia("(min-width: 1050px)");
    const resizeDeck = () => setWide(wideScreen.matches);
    wideScreen.addEventListener("change", resizeDeck);
    const media = matchMedia("(max-width: 800px)");
    const resize = () => { setCompact(media.matches); setOpen(false); };
    const click = (e: Event) => {
      const element = e.target as Element;
      if (!menu.current?.contains(element)) hideMenu();
      if (element.closest && !element.closest(".info-card, .info-toggle")) setPeek(false);
    };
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
    const control = visible ? drawer.current?.querySelector<HTMLButtonElement>(".side-toggle")
      : [...document.querySelectorAll<HTMLButtonElement>(".mobile-toggle")].find(button => button.offsetParent);
    control?.focus();
  }, [visible]);
  useEffect(() => {
    if (!stage) return;
    // 640 px of messages, the card and its margins.
    const observer = new ResizeObserver(() => setRoomy(stage.clientWidth >= 936));
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage]);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    // Closing the panel removes the focused button, so its counterpart in the header takes over.
    if (wasOpen.current && !panel.open && document.activeElement === document.body) {
      document.querySelector<HTMLButtonElement>(".bar .panel-toggle")?.focus();
    }
    wasOpen.current = panel.open;
  }, [panel.open]);
  const select = (project: number | null, chat: number | null = null) => {
    inbox.close(); sessionStorage.removeItem("braincode.composing"); setCreating(undefined);
    return run({ type: "load" }, { project, chat });
  };
  function travel(step: number) {
    inbox.close(); const next = trail.items[trail.at + step];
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
  const groups = active.filter(p => p.id !== standalone || populated.has(p.id));
  const selected = groups.find(p => p.id === only);
  useEffect(() => {
    if (state && only !== undefined && !selected) filterProject();
  }, [!!state, only, selected]);
  const sidebarProjects = selected ? [selected] : groups.filter(p => visibleProject(p.id, populated, sidebar.settings));
  const projectChats = activeChats.filter(c => c.project === project?.id);
  const availableLabels = labelChoices(projectChats, tags.labels);
  const filter = labelFilter && labelFilter.project === project?.id && availableLabels.includes(labelFilter.value)
    ? labelFilter.value : "";
  const chats = filter ? projectChats.filter(c => tags.labels[c.id]?.includes(filter)) : projectChats;
  const alert = error && <div className="problem" role="alert">
    {failure(error, t, editor && editorName(editor, language))} <button onClick={() => run({ type: "load" })}>{t.refresh}</button>
  </div>;
  const listed = activeChats.filter(c => !put(c));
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
        <PanelBridge value={primary ? bridge : {}}>
        <History boundaries={view.boundaries} chat={conversation} messages={view.messages} language={language} clock={clock}
          busy={busy} revision={view.revision} act={action => {
            if (action.type === "recall" && !emptyDraft(id)) {
              setError(new Error("pendingDrafts"));
              return;
            }
            void run(action, { project: owner.id, chat: id });
          }}
          quote={text => { if (!appendDraft(id, text)) setError(new Error("invalid")); }}
          highlight={primary ? highlight : undefined} />
        <Composer accounts={() => openSettings("accounts")} firstSend={firstSend === id} consumed={() => setFirstSend(undefined)} actions={primary ? actions : undefined} key={JSON.stringify([id, folder, recalled[id]])} state={view} folder={folder} language={language} modifier={modifier} follow={appearance.settings.follow} busy={busy}
          visit={chat => void run({ type: "load" }, { project: owner.id, chat })}
          save={body => primary ? run({ type: "message", body }) : saveSide(view, body)}
          refresh={data => receive(data, id)} />
        </PanelBridge>
      </>,
    };
  }

  const subject = target ? state?.chats.find(item => item.id === target) : chat;
  const subjectRoot = subject ? state?.projects.find(item => item.id === subject.project) : root;
  const subjectProject = subjectRoot && subject?.folder ? { ...subjectRoot, folder: subject.folder, chat: subject.id } : subjectRoot;
  /** Dialogs opened from the sidebar menu may describe a conversation that is not open. */
  const apply: Run = action => !subject || subject.id === chat?.id ? run(action) : elsewhere({ project: subject.project, chat: subject.id }, action);
  async function rename(item: Chat, quiet = false) {
    const folder = item.folder ?? state?.projects.find(owner => owner.id === item.project)?.folder;
    if (!folder || naming) return;
    setNaming(quiet ? "quiet" : "shown");
    nameFailed(undefined);
    try { receive(await shorten(item, folder), item.id); }
    catch (cause) { if (!quiet) nameFailed(briefFailure(cause, language)); }
    finally { setNaming(undefined); }
  }
  const nameNew = useEffectEvent(() => {
    if (!state || !chat || !appearance.settings.titles || naming || named.current.has(chat.id) || !wantsTitle(state, chat)) return;
    named.current.add(chat.id);
    void rename(chat, true);
  });
  // The finished answer arrives from the host, so there is no event here to react to.
  useEffect(() => nameNew(), [state]);
  function command(item: Chat, name: ChatCommand) {
    hideMenu();
    if (name === "shorten") return void rename(item);
    const own = item.id === chat?.id;
    if (name === "pin" || name === "archive" || name === "unread" || name === "settle") {
      const action: Action = name === "pin" ? { type: "pinChat", value: !item.pinned }
        : name === "archive" ? { type: "archiveChat", value: true }
        : { type: "shelve", kind: name === "unread" ? "unread" : put(item) ? null : "settled" };
      void (own ? run(action) : elsewhere({ project: item.project, chat: item.id }, action));
      return;
    }
    aim(own ? undefined : item.id);
    setModal(name);
  }
  /** The rows in the order they have on screen. Folded projects stay out. */
  const sidebarChats = () => [...document.querySelectorAll<HTMLButtonElement>("#sidebar [data-chat]")];
  function neighbor(step: number) {
    const rows = sidebarChats();
    const at = rows.findIndex(row => row.getAttribute("aria-current") === "true");
    (at < 0 ? rows.at(step < 0 ? -1 : 0) : rows[at + step])?.click();
  }
  function toComposer(selector: string, act: (element: HTMLElement) => void) {
    if (panel.open && (compact || panel.maximized)) panel.hide();
    setTimeout(() => {
      const element = [...document.querySelectorAll<HTMLElement>("main " + selector)].find(item => item.offsetParent && !item.closest("dialog"));
      if (element) act(element);
    });
  }
  const commands = {
    editor: () => {
      if (project && hasFolder && editor) openEditor(project, editor).catch(() => setError(new Error("editor")));
    },
    palette: showSearch, file: () => { if (!busy) showPalette("files"); }, find: () => { if (panel.maximized) panel.maximize(false); ask(asks + 1); },
    newChat: () => { if (!busy) showPalette("projects"); }, standalone: () => newChat(standalone), sidebar: () => toggleSidebar(), panel: () => { if (project && hasFolder) panel.toggle(); }, terminal: () => toggleTerminal(),
    maximize: () => { if (panel.open) panel.maximize(!panel.maximized); },
    previous: () => neighbor(-1), next: () => neighbor(1), back: () => travel(-1), forward: () => travel(1),
    model: () => toComposer(".model-button", element => element.click()), composer: () => toComposer(".composer textarea", element => element.focus()),
    settings: () => openSettings(), shortcuts: () => openSettings("shortcuts"),
  };
  const names = surfaceNames(language);
  const others = !!chat && activeChats.some(item => item.id !== chat.id);
  const reasons: Reasons = {
    ...(!state?.repository && { changes: t.noGit, pull: t.noGit }),
    ...(!chat ? { agents: t.needsChat, side: t.needsChat } : {
      ...(!state?.chats.some(item => item.parent === chat.id) && { agents: t.noChildren }),
      ...(!others && { side: t.noOthers }),
    }),
  };
  function choose(surface: Surface) {
    if (surface === "side") setModal("sideChat");
    else panel.show(surface);
  }
  function openGit(commit: boolean | "both" = false) {
    setPeek(false);
    requestGit({ mode: commit === "both" ? "both" : commit ? "commit" : "changes" });
    panel.show("changes");
  }
  function toggleTerminal() {
    if (!project || !hasFolder) return;
    if (panel.tabs.includes("terminal")) panel.release("terminal");
    setTerminal(drawerOpen ? undefined : project.id);
  }
  async function start(action: ProjectAction) {
    if (!project) return;
    try {
      const tab = await post<{ id: number }>("terminal", { project: project.id, chat: project.chat, action: { type: "run", id: action.id, folder: project.folder } });
      try { sessionStorage.setItem("braincode.terminal." + project.id, JSON.stringify([tab.id])); }
      catch { /* The terminal list still shows it. */ }
      launch(n => n + 1);
      if (panel.tabs.includes("terminal")) panel.show("terminal");
      else setTerminal(project.id);
    } catch (cause) { setError(cause instanceof Error ? cause : new Error()); }
  }
  function openAction(action?: ProjectAction) {
    editAction(action);
    setModal("action");
  }
  function paletteCommands(): Command[] {
    const label = shortcutNames[language];
    const turkish = language === "tr";
    const light = document.documentElement.dataset.scheme === "light";
    return [
      ...inbox.commands, { id: "standalone", name: t.standalone, words: "new conversation sohbet", keys: "standalone", run: commands.standalone },
      { id: "new", name: label.newChat, words: "new conversation", keys: "newChat", run: commands.newChat },
      ...(project && hasFolder ? [
        { id: "file", name: label.file, words: "find file dosya ara", keys: "file" as const, run: commands.file },
        { id: "terminal", name: drawerOpen ? (turkish ? "Terminali kapat" : "Close terminal") : turkish ? "Terminali aç" : "Open terminal", words: "shell console komut", keys: "terminal" as const, run: commands.terminal },
        { id: "panel", name: panel.open ? (turkish ? "Yan paneli kapat" : "Close side panel") : turkish ? "Yan paneli aç" : "Open side panel", words: "sağ right", keys: "panel" as const, run: commands.panel },
        ...(state?.actions ?? []).map(action => ({ id: actionKey(project.id, action), name: t.runAction + ": " + action.name, words: action.command + " run command komut",
          run: () => void start(action) })),
        ...(project.id === standalone ? [] : [{ id: "add-action", name: t.addAction, words: "run test build script eylem action", run: () => openAction() }]),
        ...(["files", "changes", "pull", "brain", "agents", "side"] as const).filter(name => !reasons[name])
          .map(name => ({ id: name, name: names[name], words: name + " panel git diff", run: () => choose(name) })),
        ...(state?.repository ? [{ id: "commit", name: t.commit, words: "git kaydet", run: () => openGit(true) }] : []),
        ...(state?.editors ?? []).map(id => ({ id: "editor-" + id, name: openIn(id, language), words: "editor düzenleyici klasör folder", run: () => {
          openEditor(project, id).catch(() => setError(new Error("editor")));
        } })),
      ] : []),
      ...(chat ? [
        { id: "find", name: label.find, words: "search ara", keys: "find" as const, run: commands.find },
        { id: "rename", name: t.rename, words: "title başlık sohbet", run: () => command(chat, "rename") },
        { id: "pin", name: chat.pinned ? t.unpinChat : t.pinChat, words: "pin", run: () => command(chat, "pin") },
        { id: "settle", name: put(chat) ? t.unsettle : t.settle, words: "settle done bitti tamam", run: () => command(chat, "settle") },
        { id: "snooze", name: t.snooze, words: "later sonra hatırlat remind", run: () => command(chat, "snooze") },
        { id: "unread", name: t.unread, run: () => command(chat, "unread") },
        { id: "archive", name: turkish ? "Sohbeti arşivle" : "Archive conversation", run: () => command(chat, "archive") },
        ...(!chat.parent && chat.project !== standalone ? [{ id: "child", name: t.child, words: "agent", run: () => command(chat, "child") }] : []),
      ] : []),
      { id: "theme", name: turkish ? (light ? "Koyu temaya geç" : "Açık temaya geç") : light ? "Switch to dark mode" : "Switch to light mode",
        words: "tema theme dark light koyu açık", run: () => appearance.change({ mode: light ? "dark" : "light" }) },
      { id: "sidebar", name: turkish ? "Kenar çubuğunu aç veya kapat" : "Show or hide the sidebar", keys: "sidebar" as const, run: commands.sidebar },
      { id: "phone", name: turkish ? "Telefon veya tablet eşleştir" : "Pair a phone or tablet", words: "qr device cihaz", run: () => openSettings("phone") },
      { id: "add", name: t.add, words: "project proje ekle add clone open folder klasör", run: addProject },
      { id: "group", name: t.group, run: () => setModal("group") },
      { id: "labels", name: t.labels, words: "etiket label toplu bulk", run: () => setModal("labels") },
      { id: "usage", name: t.usage, words: "kota quota limit token", run: () => setModal("usage") },
      { id: "settings", name: label.settings, words: "preferences tercih", keys: "settings" as const, run: commands.settings },
      { id: "shortcuts", name: label.shortcuts, words: "keyboard klavye tuş", keys: "shortcuts" as const, run: commands.shortcuts },
    ];
  }
  const openBrain = useEffectEvent(() => panel.show("brain"));
  const newPull = pullRequest && pullRequest.project === state?.project && pullRequest.folder === project?.folder ? pullRequest.repo : undefined;
  const register = useCallback((value?: Reviewer) => setReviewer(value), []);
  const bridge = { card: cardSlot, openAgents: () => { setPeek(false); panel.show("agents"); }, agents: agentSlot, openBrain: () => openBrain(), register };
  function surface(tab: Tab, visible: boolean) {
    if (!project || !state) return null;
    switch (surfaceOf(tab)) {
      case "terminal": return <TerminalPanel project={project} language={language} visible={visible} stamp={launched} attach={attach} />;
      case "files": return <Files project={project} language={language} visible={visible} attach={attach} saved={() => tick(n => n + 1)} editor={editor} target={fileTarget} />;
      case "changes": return <GitPanel project={project} language={language} visible={visible} changed={() => tick(n => n + 1)}
        request={gitRequest} handled={() => requestGit(undefined)} chat={chat?.id} />;
      case "pull": return <PullPanel key={newPull} repo={newPull} cancel={() => createPull(undefined)} project={project} language={language} />;
      case "brain": return <BrainPanel selection={current} project={project.name} language={language} stamp={settled}
        reviewer={reviewer} openSettings={() => openSettings("brain")} />;
      case "agents": return <div className="panel-agents" ref={visible ? setAgentSlot : undefined} />;
      case "side": return visible && side?.chat && side.chat === beside ? <div className="chat-pane">{pane(side, false).content}</div> : null;
    }
  }
  const leadControls = !visible && <>
    <WindowControls language={language} />
    <button className="square mobile-toggle" aria-label={t.sidebar} title={t.sidebar} aria-expanded="false" aria-controls="sidebar"
      onClick={toggleSidebar}><Icon name="sidebar" /></button>
  </>;
  const panelTools = <>
    <button className="square terminal-toggle" title={withKeys(t.terminalPanel, "terminal")} aria-label={t.terminalPanel}
      aria-expanded={drawerOpen} onClick={toggleTerminal}><Icon name="panelBottom" /></button>
    <button className="square panel-toggle" title={withKeys(t.sidePanel, "panel")} aria-label={t.sidePanel} aria-expanded={panel.open}
      onClick={panel.toggle}><Icon name="panelRight" /></button>
  </>;
  const attach = attachmentChat ? (value: string) => {
    if (!appendDraft(attachmentChat, value)) setError(new Error("invalid"));
  } : undefined;
  return <div className={firstRun ? "workspace first-run" : "workspace"}>
    <Download text={t} run={run} />
    {!open && <a className="skip" href="#content" onClick={event => {
      event.preventDefault();
      document.getElementById("content")?.focus();
    }}>{t.jump}</a>}
    {open && <button className="backdrop" tabIndex={-1} aria-label={t.close} onClick={toggleSidebar} />}
    {state && !firstRun && <Sidebar inbox={inbox.sidebar} browsing={inbox.active} recent={recent} clear={() => remember()} search={showSearch} update={updates.button} revision={state.revision} ref={drawer} language={language} visible={visible} compact={compact} busy={busy}
      rendered={JSON.stringify([state, secondary, beside ? side : undefined].flatMap(view => {
        const last = view?.messages.at(-1);
        return view?.chat && last?.status !== "running" ? [[view.chat, last?.id ?? 0]] : [];
      }))}
      modifier={modifier} projects={sidebarProjects} hidden={selected ? 0 : groups.length - sidebarProjects.length}
      projectMenu={{ projects: groups, selected, choose: filterProject, edit: id => void select(id).then(ok => { if (ok) setModal("edit"); }),
        pin: p => void elsewhere({ project: p.id, chat: null }, { type: "pin", value: !p.pinned }) }} chats={activeChats}
      current={{ project: project?.id, chat: chat?.id }} filter={filter} clearFilter={() => filterBy(undefined)}
      accents={accents} labels={tags.labels} travel={travel} newChat={id => id === undefined ? commands.newChat() : newChat(id)} refresh={refresh} sync={refreshIdle} toggle={toggleSidebar}
      canGo={{ back: trail.at > 0, forward: trail.at < trail.items.length - 1 }} select={select}
      alerts={appearance.settings.alerts} open={[state, secondary, beside ? side : undefined].flatMap(view => view?.chat ? [view.chat] : [])}
      menu={setMenuPoint} settings={openSettings} show={dialog => dialog === "search" ? showSearch() : dialog === "add" ? addProject() : setModal(dialog)} />}
    {palette && state && <Palette picker={palette === "projects"} accents={accents} newChat={newChat} add={addProject} sourcesMode={palette === "sources"}
        source={value => { setSource(value); setModal(value === "url" || value === "github" ? "add" : value); }} back={() => showSearch()}
        initial={palette === "all" ? initial : ""} remember={remember} language={language} files={palette === "files"} commands={paletteCommands()} chats={activeChats} projects={active} project={project} current={chat?.id}
        close={() => showPalette(undefined)} setFiles={on => showPalette(on ? "files" : "all")} select={(owner, id) => void select(owner, id)}
        openHit={hit => { inbox.close(); void run({ type: "load" }, { project: hit.project, chat: hit.chat }, hit); }}
        openSetting={key => { aimSettings({ section: settings[key].in, setting: key }); setModal("settings"); }}
        openFile={path => { inbox.close(); openFile({ path }); panel.show("files"); }} />}
    <Conversation value={{ projects: active, start: inbox.start }}><div className="surface" inert={open}>
      {inbox.render(active, leadControls, visible && !compact) || <div className="workspace-content" data-max={panel.maximized}>
      <div className="stage-column">
      <header className="bar" data-tauri-drag-region="deep">
        {state && !firstRun ? leadControls : <WindowControls language={language} />}
        <div className="crumbs">
          {!project ? <span className={!state || firstRun ? "brand" : ""}>{!state || firstRun ? <><img src="/braincode.png" alt="" />BrainCode</> : t.home}</span> : <>
            <button aria-label={project.name} title={project.folder} onClick={() => select(project.id)}>
              <ProjectBadge id={project.id} name={project.name} color={accents[project.id]} /><span className="truncate">{project.name}</span>
            </button>
            <Icon name="right" />{chat ? <button className="chat-title" title={chat.title} aria-haspopup="menu" onClick={() => {
              if (!menu.current) return;
              menu.current.open = !menu.current.open;
              menu.current.querySelector("summary")?.focus();
            }}><span className="truncate">{chat.title}</span></button>
              : <span className="truncate">{creating === project.id ? t.newChat : t.chats}</span>}
            {chat?.folder && project.id !== standalone && <span className="truncate" title={chat.folder}><Icon name="branch" /> {chat.folder.split(/[\\/]/).at(-1)}</span>}
            <details onKeyDown={menuKeys} ref={menu} className="tools">
              <summary title={t.more} aria-label={t.more} className="square"><Icon name="more" /></summary>
              <div>
                <div ref={setActions} className="action-list" />
                {creating !== project.id && <div onClick={hideMenu}>
                {chat ? <ChatActions chat={chat} text={t} act={name => command(chat, name)} movable={active.length > 1} splittable={wide && others} /> : project.id !== standalone && <>
                  <button onClick={() => setModal("edit")}><Icon name="edit" />{t.edit}</button>
                  <button onClick={() => run({ type: "pin", value: !project.pinned })}><Icon name="pin" />{project.pinned ? t.unpin : t.pin}</button>
                  <button onClick={() => run({ type: "archiveProject", value: true })}><Icon name="archive" />{t.archive}</button>
                  <button className="destructive" onClick={() => setModal("remove")}><Icon name="trash" />{t.remove}</button>
                </>}
                <button className="project-color" onClick={() => setModal("projectColor")}><Icon name="contrast" />{t.projectColor}</button>
                </div>}
              </div>
            </details>
          </>}
        </div>
        <div className="bar-tools">
          {!state || firstRun ? hostMenu : <>
            <button className="square info-toggle" title={t.info} aria-label={t.info} aria-expanded={infoShown}
              onClick={() => showInfo(!infoShown)}><Icon name="info" /></button>
            {project && hasFolder && !panel.open && panelTools}
          </>}
        </div>
      </header>
      {updates.notice}
      {asks > 0 && chat && <FindBar language={language} chat={chat.id} asks={asks} close={() => ask(0)} />}
      <div className="stage" ref={setStage} data-roomy={roomy}>
      <main id="content" tabIndex={-1} aria-busy={busy}>
        {!modal && alert}
        {naming === "shown" && <small className="naming" role="status">{t.shortening}</small>}
        {nameProblem && <div className="problem" role="alert">{nameProblem} <button onClick={() => nameFailed(undefined)}>{t.close}</button></div>}
        {!state && !error && <div className="loading">{t.loading}</div>}
        {firstRun && <section className="setup" aria-label={t.add}>
          <Welcome language={language} start={() => newChat(standalone)} />
          <ProjectForm kind="add" text={t} state={state} run={run} inline busy={busy} />
        </section>}
        {!firstRun && !project && state && <div className="start">
          <section className="recent">
            <div className="row list-heading">
              <h1>{t.projects}</h1>
              <div className="start-actions">
                <button className="primary" disabled={busy} onClick={addProject}><Icon name="add" />{t.add}</button>
              </div>
            </div>
            {!active.length && <button onClick={() => openSettings("archive")}><Icon name="archive" />{t.archives}</button>}
            {groups.map(p => <button key={p.id} title={p.folder} onClick={() => select(p.id)}>
              <Icon name={p.pinned ? "pin" : "folder"} /><b className="truncate">{p.name}</b>
              <small className="truncate folder-path"><bdi dir="ltr">{p.folder}</bdi></small>
            </button>)}
          </section>
          {!!listed.length && <section className="recent">
            <div className="row list-heading">
              <h2>{t.chats}</h2>
              {listed.length > 6 && <button aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>
                {showAll ? t.showLess : t.showAll}<Icon name="down" />
              </button>}
            </div>
            {(showAll ? listed : listed.slice(0, 6)).map(c => <button key={c.id} onClick={() => select(c.project, c.id)}>
              <Icon name="chat" /><span className="truncate">{c.title}</span>
              <small className="truncate">{activeNames.get(c.project)}</small>
            </button>)}
          </section>}
        </div>}
        {project && state && <div className="work">
          {!state.available && <div className="problem">{t.missing} {!chat?.folder && <button onClick={() => setModal("edit")}>{t.edit}</button>}</div>}
          {chat ? <Split language={language} main={pane(state, true)} second={secondary && pane(secondary, false)}
            active={activePane ?? chat.id} activate={focus} close={() => { setSide(undefined); setSplit(false); focus(undefined); }} /> : creating === project.id ?
            <NewConversation accounts={() => openSettings("accounts")} key={project.id} actions={actions} projects={active} select={newChat} project={project} language={language} modifier={modifier} busy={busy || !state.available}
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
              {state.repository && <button className="git" title={t.git} onClick={() => openGit()}><Icon name="branch" />Git</button>}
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
              {c.pinned && <Icon name="pin" />}<span className="truncate">{c.title}</span><LabelText values={tags.labels[c.id]} />{put(c) && <small>{c.shelf === "settled" ? t.aside : t.asleep}</small>}<Icon name="right" />
            </button>)}
          </section>}
        </div>}
      </main>
      {infoShown && state && !firstRun && <InfoCard key={project?.folder} language={language} host={host(() => openSettings("phone"), hasFolder ? project?.folder : undefined)} cardSlot={setCardSlot}
        createPull={repo => { setPeek(false); if (project) createPull({ repo, project: project.id, folder: project.folder }); panel.show("pull"); }} inbox={inbox.buttons} project={hasFolder ? project : undefined}
        repository={state.repository} editors={state.editors} editor={editor} chooseEditor={chooseEditor} stamp={[ticks, state.messages.length, state.messages.at(-1)?.status].join()}
        openGit={openGit} changed={() => void refreshIdle()} commands={state.actions} start={action => void start(action)} edit={openAction} />}
      </div>
      {project && drawerOpen && <Suspense fallback={<small>{t.loading}</small>}>
        <TerminalPanel key={project.id + project.folder} project={project} language={language} stamp={launched} hide={() => setTerminal(undefined)}
          attach={attach} />
      </Suspense>}
      {firstRun && <footer className="setup-footer">
        <button onClick={() => openSettings()}><Icon name="gear" />{t.settings}</button>
        {languageControl}
      </footer>}
      </div>
      {project && hasFolder && state && (panel.open || panel.tabs.length > 0) && <SidePanel key={project.id + project.folder} language={language} panel={panel} reasons={reasons}
        choose={choose} names={beside && side?.chat === beside ? { ["side:" + beside]: side.chats.find(item => item.id === beside)?.title ?? names.side } : {}}
        lead={leadControls} tools={panelTools}>
        {(tab, visible) => <Suspense fallback={<small className="loading">{t.loading}</small>}>{surface(tab, visible)}</Suspense>}
      </SidePanel>}
      </div>}
    </div></Conversation>
    {menuPoint && <ContextMenu key={JSON.stringify([menuPoint.chat.id, menuPoint.x, menuPoint.y])} point={menuPoint} close={() => setMenuPoint(undefined)}>
      <ChatActions chat={menuPoint.chat} text={t} act={name => command(menuPoint.chat, name)} movable={active.length > 1}
        splittable={wide && !!chat && menuPoint.chat.id !== chat.id} />
    </ContextMenu>}
    {modal === "settings" && state && <Suspense>
      <Settings commands={paletteCommands()} language={language} initial={section.section} target={section.setting} close={() => { closeModal(); setError(undefined); }} locked={updates.installing || busy} alert={alert}
        editors={state.editors} editor={editor} chooseEditor={chooseEditor}
        languageControl={languageControl} updates={updates.settings} appearance={appearance} sidebar={sidebar}
        state={state} project={project} projects={active} chats={activeChats} emptyProjects={active.filter(p => p.id !== standalone && !populated.has(p.id))}
        archived={archived} archivedChats={archivedChats} run={run} restore={(target, action) => void elsewhere(target, action)}
        open={(owner, id) => void select(owner, id)} />
    </Suspense>}
    {modal === "usage" && state && <Suspense><Usage language={language} chat={chat?.id} alert={alert}
      locked={updates.installing || busy} close={() => { closeModal(); setError(undefined); }} /></Suspense>}
    {modal && modal !== "settings" && modal !== "usage" && state && <Modal key={modal} className={modal === "group" ? "group-dialog" : undefined} text={t} title={source && source !== "group" ? sources.find(s => s.id === source)![language][0] : t[modal]}
      tools={source && <button className="square" disabled={busy} aria-label={t.goBack} title={t.goBack} onClick={() => { closeModal(); setError(undefined); addProject(); }}><Icon name="left" /></button>}
      locked={updates.installing || busy} close={() => { closeModal(); setError(undefined); }}>
      {alert}
      <fieldset disabled={busy || updates.installing}>
        {modal === "moveChat" && subjectProject && subject && <MoveChat text={t} run={apply} project={subjectProject} choices={active.filter(p => p.id !== standalone && p.id !== subjectProject.id)} />}
        {(modal === "split" || modal === "sideChat") && <div className="matches split-picker">
          {activeChats.filter(c => c.id !== chat?.id).map(c =>
            <button key={c.id} onClick={() => openSide(c, modal === "split" ? "split" : "panel")}>
              <Icon name="chat" /><span className="truncate">{c.title}</span>
              <small className="truncate">{activeNames.get(c.project)}</small>
            </button>)}
        </div>}
        {modal === "action" && <ActionForm key={editing?.id} language={language} action={editing} run={run} busy={busy} />}
        {modal === "snooze" && <Snooze language={language} choose={until => void apply({ type: "shelve", kind: "snoozed", until })} />}
        {modal === "labels" && <LabelEditor projects={active} apply={batch} language={language} project={state.project} allChats={activeChats} current={subject?.id} {...tags} />}
        {modal === "projectColor" && project && <div className="color-choices">
          {choices.map(color => <button key={color} data-accent={color} aria-pressed={accents[project.id] === color}
            onClick={() => markProject(project.id, color)}>
            <Icon name="folder" />{colors[color][language]}{accents[project.id] === color && <Icon name="check" />}
          </button>)}
          <button aria-pressed={!accents[project.id]} onClick={() => markProject(project.id)}>
            <Icon name="folder" />{t.reset}{!accents[project.id] && <Icon name="check" />}
          </button>
        </div>}
        {(modal === "group" || modal === "add" || modal === "createProject" || modal === "edit") &&
          <ProjectForm source={source} text={t} project={root} kind={modal} state={state} run={run} close={closeModal} language={language} mark={markProject} />}
        {(modal === "child" || modal === "rename") && <form onSubmit={e => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          const title = String(form.get("title"));
          if (modal === "child" && subject) {
            void run({ type: "newChat", parent: subject.id, title, checkout: checkout(form) }, { project: subject.project, chat: subject.id });
            return;
          }
          if (modal === "rename") void apply({ type: modal, title });
        }}>
          <label htmlFor="title">{t.title}</label>
          <input id="title" name="title" autoFocus required maxLength={100} defaultValue={modal === "rename" ? subject?.title : ""} />
          {modal === "child" && subjectRoot && <><small>{t.childHint}</small><Worktree project={subjectRoot} language={language} /></>}
          <div className="form-buttons"><button type="button" onClick={() => closeModal()}>{t.cancel}</button><button className="primary" disabled={busy}>{modal === "rename" ? t.save : t.child}</button></div>
        </form>}
        {(modal === "remove" || modal === "delete") && <>
          <b>{modal === "remove" ? project?.name : subject?.title}</b>
          <p>{modal === "remove" ? t.removeWarning : t.deleteWarning}</p>
          {modal === "delete" && subject?.project === standalone && <p className="clone-path">{t.kept} {subject.folder}</p>}
          {modal === "remove" && <small>{t.chats} · {state.chats.filter(c => c.project === project?.id).length}</small>}
          <div className="form-buttons">
            <button onClick={() => closeModal()}>{t.cancel}</button>
            <button className="danger" onClick={() => modal === "remove" ? run({ type: "removeProject" }) : apply({ type: "removeChat" })}>{t[modal]}</button>
          </div>
        </>}
      </fieldset>
    </Modal>}
  </div>;
}
