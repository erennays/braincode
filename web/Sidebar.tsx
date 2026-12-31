import { CardMenu } from "./CardMenu";
import { QuestionBadge } from "./Questions";
import { Alerts } from "./Alerts";
import { ChatActivity, useActivity } from "./ChatActivity";
import { useEffect, useEffectEvent, useState, type Ref } from "react";
import { ago } from "./ago";
import { ProjectMenu } from "./ProjectMenu";
import { ProjectBadge } from "./Badge";
import type { MenuPoint } from "./ChatMenu";
import { Resizer, useWidth } from "./Resizer";
import { readDevice, writeDevice } from "./device";
import { Icon } from "./Icon";
import { network } from "./network";
import { withKeys } from "./shortcuts";
import { LabelText } from "./Labels";
import type { Language } from "./language";
import type { Color } from "./projectColors";
import type { Section } from "./settingsIndex";
import { whenText } from "./Snooze";
import { WindowControls } from "./WindowControls";
import type { Chat, Project } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";

const limit = 6;
export const put = (chat: Chat) => chat.shelf === "settled" || chat.shelf === "snoozed";

function storedFolds() {
  const saved = readDevice("folded");
  return new Set(Array.isArray(saved) ? saved.filter(id => Number.isSafeInteger(id)) as number[] : []);
}

type Props = {
  inbox: React.ReactNode; browsing: boolean;
  recent: string[]; search: (text: string) => void; clear: () => void; update: React.ReactNode;
  ref: Ref<HTMLElement>;
  language: Language;
  visible: boolean;
  compact: boolean;
  busy: boolean;
  modifier: string;
  projects: Project[];
  projectMenu: Pick<React.ComponentProps<typeof ProjectMenu>, "projects" | "selected" | "choose" | "edit" | "pin">;
  hidden: number;
  chats: Chat[];
  revision: number; alerts: boolean; open: number[]; rendered: string;
  current: { project?: number; chat?: number };
  filter: string;
  clearFilter: () => void;
  accents: Record<number, Color>;
  labels: Record<number, string[]>;
  travel: (step: number) => void;
  canGo: { back: boolean; forward: boolean };
  select: (project: number | null, chat?: number | null) => void;
  newChat: (project?: number) => void;
  show: (dialog: "group" | "search" | "add" | "usage") => void;
  settings: (section?: Section) => void;
  refresh: () => void;
  /** Loads conversations that a scheduled message opened. */
  sync: () => void;
  toggle: () => void;
  menu: (point: MenuPoint) => void;
};

export function Sidebar(props: Props) {
  const { language, compact, busy, projects, chats, current, filter, accents, labels, canGo, select, show, settings } = props;
  const t = workspaceCopy[language];
  const [viewport, setViewport] = useState(() => window.innerWidth);
  useEffect(() => {
    const resize = () => setViewport(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const size = useWidth("sidebarWidth", { min: 326, max: Math.max(326, viewport - 640), initial: 326 });
  const polled = useActivity(props.rendered, JSON.stringify(props.open), props.revision, props.sync);
  const activity = polled ?? {};
  const pending = Object.keys(activity).map(Number);
  const discover = useEffectEvent(() => { if (pending.some(id => !chats.some(c => c.id === id))) props.sync(); });
  useEffect(() => discover(), [polled]);
  const [folded, setFolded] = useState(storedFolds);
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set());
  const [shelves, setShelves] = useState<ReadonlySet<number>>(new Set());
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 60_000);
    return () => clearInterval(timer);
  }, []);

  function fold(id: number) {
    const next = new Set(folded);
    if (!next.delete(id)) next.add(id);
    setFolded(next);
    writeDevice("folded", [...next]);
  }

  const row = (p: Project, chat: Chat) => <button key={chat.id} data-chat={chat.id} title={chat.title} aria-current={chat.id === current.chat} onClick={() => select(p.id, chat.id)}
    onContextMenu={e => {
      e.preventDefault();
      const box = e.currentTarget.getBoundingClientRect();
      props.menu({ chat, x: e.clientX || box.left + 36, y: e.clientY || box.bottom });
    }}>
    {chat.pinned && <Icon name="pin" />}<span className="truncate">{chat.title}</span><LabelText values={labels[chat.id]} />
    <ChatActivity language={language} status={activity[chat.id]?.status} time={chat.shelf === "snoozed" && chat.until ? whenText(new Date(chat.until * 1000), language)
      : chat.activity ? ago(chat.activity, now, language) : ""} />
  </button>;

  function group(p: Project) {
    const owned = chats.filter(chat => chat.project === p.id);
    // Anything that needs attention stays in the list, whatever was chosen before.
    const all = owned.filter(chat => activity[chat.id] || !put(chat));
    const aside = owned.filter(chat => !all.includes(chat));
    const matching = filter && p.id === current.project ? all.filter(chat => labels[chat.id]?.includes(filter)) : all;
    const whole = expanded.has(p.id);
    const visible = matching.filter((chat, i) => whole || chat.pinned || i < limit || chat.id === current.chat || pending.includes(chat.id));
    const open = props.projectMenu.selected?.id === p.id || !folded.has(p.id);
    return <div key={p.id} className="project-group">
      <div className="project-row">
        {!props.projectMenu.selected && <button className="fold" aria-expanded={open} aria-label={p.name + " · " + t.chats} onClick={() => fold(p.id)}><Icon name="right" /></button>}
        <button className="project-name" title={p.folder} aria-current={p.id === current.project && !current.chat} onClick={() => select(p.id)}>
          <ProjectBadge id={p.id} name={p.name} color={accents[p.id]} />
          <span className="truncate">{p.name}</span>
          {all.some(c => !(open && visible.includes(c)) && ["approval", "question"].includes(activity[c.id]?.status)) && <QuestionBadge language={language} />}
          {p.shared && <span className="shared-mark" title={t.badge} aria-label={t.badge} role="img"><Icon name="layers" /></span>}
          {p.pinned && <Icon name="pin" />}
          {!!all.length && <small>{all.length}</small>}
        </button>
        <button className="square add-chat" title={t.newChat} aria-label={t.newChat + " · " + p.name} disabled={busy}
          onClick={() => props.newChat(p.id)}><Icon name="compose" /></button>
      </div>
      {open && !!(matching.length || aside.length) && <div className="chat-list">
        {filter && p.id === current.project && <button className="clear-filter" title={t.clearFilter} aria-label={t.clearFilter} onClick={props.clearFilter}>
          <span className="truncate">#{filter}</span><Icon name="close" />
        </button>}
        {visible.map(chat => row(p, chat))}
        {(whole || matching.length > visible.length) && <button className="show-more" aria-expanded={whole} onClick={() => {
          const next = new Set(expanded);
          if (!next.delete(p.id)) next.add(p.id);
          setExpanded(next);
        }}>{whole ? t.showLess : t.moreChats.replace("#", String(matching.length - visible.length))}</button>}
        {!!aside.length && <button className="show-more" aria-expanded={shelves.has(p.id)} onClick={() => {
          const next = new Set(shelves);
          if (!next.delete(p.id)) next.add(p.id);
          setShelves(next);
        }}><Icon name="right" />{([["settled", t.aside], ["snoozed", t.asleep]] as const)
          .map(([kind, name]) => [name, aside.filter(chat => chat.shelf === kind).length] as const)
          .filter(([, count]) => count).map(([name, count]) => name + " " + count).join(" · ")}</button>}
        {shelves.has(p.id) && <div className="aside">{aside.map(chat => row(p, chat))}</div>}
      </div>}
    </div>;
  }

  return <>
    {props.alerts && <Alerts activity={polled} chats={chats} open={props.open} language={language} select={select} />}
    <aside ref={props.ref} id="sidebar" hidden={!props.visible} aria-label={t.projects} style={{ "--sidebar": size.width + "px" } as React.CSSProperties}>
    <Resizer {...size} collapse={props.toggle} label={t.sidebarWidth} variable="--sidebar" edge="right" />
    <div className="brand-row" data-tauri-drag-region="deep">
      <canvas ref={network} aria-hidden="true" />
      <WindowControls language={language} />
      <button className="square side-toggle" title={withKeys(t.sidebar, "sidebar")} aria-label={t.sidebar} aria-expanded="true" aria-controls="sidebar" onClick={props.toggle}>
        <Icon name={compact ? "close" : "sidebar"} />
      </button>
      <button className="brand" aria-label="BrainCode" title={t.home} onClick={() => select(null)}><img src="/braincode.png" alt="" /><span>BrainCode</span></button>
      <button className="square travel" title={withKeys(t.goBack, "back")} aria-label={t.goBack} disabled={busy || !canGo.back} onClick={() => props.travel(-1)}><Icon name="back" /></button>
      <button className="square travel" title={withKeys(t.goForward, "forward")} aria-label={t.goForward} disabled={busy || !canGo.forward} onClick={() => props.travel(1)}><Icon name="forward" /></button>
    </div>
    <div className="search-row">
      <div className="side-search">
      <button className="search" title={withKeys(t.search, "palette")} onClick={() => show("search")}><Icon name="search" />{t.search}</button>
      {!!props.recent.length && <CardMenu icon="recent" label={language === "tr" ? "Son aramalar" : "Recent searches"}>
        {props.recent.map(text => <button key={text} onClick={() => props.search(text)}><span className="truncate">{text}</span></button>)}
        <hr />
        <button onClick={props.clear}>{language === "tr" ? "Arama geçmişini temizle" : "Clear search history"}</button>
      </CardMenu>}
      </div>
      <ProjectMenu {...props.projectMenu} pending={props.projectMenu.selected ? chats.filter(c =>
        c.project !== props.projectMenu.selected?.id && ["approval", "question"].includes(activity[c.id]?.status)).length : 0} language={language} accents={accents} busy={busy} show={show} />
      <button className="square new-chat" title={withKeys(t.newChat, "newChat")} aria-label={t.newChat} disabled={busy} onClick={() => props.newChat()}><Icon name="compose" /></button>
    </div>
    <div className="side-heading">
      <button className="project-index" onClick={() => select(null)}>{t.projects}</button>
      <button className="square" title={t.group} aria-label={t.group} disabled={busy} onClick={() => show("group")}><Icon name="add" /></button>
      <button className="square sidebar-options" aria-label={t.sidebarSettings} title={t.sidebarSettings}
        onClick={() => settings("sidebar")}><Icon name="sliders" /></button>
    </div>
    <nav aria-label={t.projects}>
      {projects.map(group)}
      {props.hidden > 0 && <button className="hidden-projects" onClick={() => settings("sidebar")}>{t.hiddenProjects} · {props.hidden}</button>}
    </nav>
    <div className="side-bottom">
      {!props.browsing && <button className="square settings" title={withKeys(t.settings, "settings")} aria-label={t.settings} onClick={() => settings()}><Icon name="gear" /></button>}
      {props.inbox}
      {!props.browsing && <>
      <button className="square" title={t.usage} aria-label={t.usage} onClick={() => show("usage")}><Icon name="meter" /></button>
      <button className="square automations" title={t.automation} aria-label={t.automation} onClick={() => settings("automation")}><Icon name="clock" /></button>
      <button className="square archives" title={t.archives} aria-label={t.archives} onClick={() => settings("archive")}><Icon name="archive" /></button>
      <button className="square workspace-refresh" title={t.refresh} aria-label={t.refresh} disabled={busy} onClick={props.refresh}><Icon name="refresh" /></button>
      </>}
      {props.update}
    </div>
  </aside></>;
}
