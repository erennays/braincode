import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { stepFocus } from "./ActionMenu";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { surfaceOf, surfaces, type Surface, type Tab } from "./panels";
import { Resizer, useWidth } from "./Resizer";
import type { usePanel } from "./usePanel";
import "./panel.css";

const copy = {
  en: {
    ask: "What do you want to open?", panel: "Side panel", add: "Open another surface", close: "Close tab", tabs: "Panel tabs",
    maximize: "Maximize panel", restore: "Restore panel", back: "Back to the conversation",
    resize: "Panel width. Use the arrow keys, Enter resets it.",
    terminal: "Terminal", files: "Files", changes: "Changes", pull: "Pull request", brain: "Second Brain", agents: "Subagents", side: "Side chat",
  },
  tr: {
    ask: "Ne açmak istersin?", panel: "Yan panel", add: "Yeni sekme aç", close: "Sekmeyi kapat", tabs: "Panel sekmeleri",
    maximize: "Paneli büyüt", restore: "Paneli küçült", back: "Sohbete dön",
    resize: "Panel genişliği. Ok tuşlarıyla ayarla, Enter ile sıfırla.",
    terminal: "Terminal", files: "Dosyalar", changes: "Değişiklikler", pull: "Pull request", brain: "Second Brain", agents: "Subagent’lar", side: "Yan sohbet",
  },
};
const letters: Record<Surface, string> = { terminal: "T", files: "F", changes: "D", pull: "P", brain: "N", agents: "A", side: "S" };
const icons = { terminal: "terminal", files: "files", changes: "diff", pull: "pull", brain: "brain", agents: "robot", side: "chat" } as const;
export const surfaceNames = (language: Language) => copy[language];

/** Why a surface cannot open here. Missing entries can open. */
export type Reasons = Partial<Record<Surface, string>>;

function SurfaceList({ language, reasons, choose, focus }: {
  language: Language; reasons: Reasons; choose: (surface: Surface) => void; focus: boolean;
}) {
  const t = copy[language];
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focus) list.current?.querySelector<HTMLElement>("button:enabled")?.focus();
  }, []);
  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (stepFocus(event, event.currentTarget)) return;
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const surface = surfaces.find(name => letters[name] === event.key.toUpperCase());
    if (!surface || reasons[surface]) return;
    event.preventDefault();
    choose(surface);
  }
  return <div ref={list} className="surface-list" role="group" aria-label={t.ask} onKeyDown={keyDown}>
    {surfaces.map(name => <button key={name} disabled={!!reasons[name]} aria-keyshortcuts={letters[name]} onClick={() => choose(name)}>
      <Icon name={icons[name]} /><span>{t[name]}</span>
      {reasons[name] ? <small>{reasons[name]}</small> : <kbd>{letters[name]}</kbd>}
    </button>)}
  </div>;
}

export function SidePanel({ language, panel, reasons, choose, names, lead, tools, children }: {
  language: Language;
  panel: ReturnType<typeof usePanel>;
  reasons: Reasons;
  choose: (surface: Surface) => void;
  /** Titles for tabs that show a particular conversation. */
  names: Record<Tab, string>;
  /** Window and sidebar controls, shown while the panel covers the header that holds them. */
  lead: ReactNode;
  tools: ReactNode;
  children: (tab: Tab, visible: boolean) => ReactNode;
}) {
  const t = copy[language];
  const { tabs, active, open, maximized } = panel;
  const size = useWidth("panelWidth", { min: 320, max: 1400, initial: 0 });
  const [seen, see] = useState<Tab[]>([]);
  if (open && active && !seen.includes(active)) see([...seen, active]);
  const strip = useRef<HTMLDivElement>(null);
  const [adding, add] = useState(false);
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (open) strip.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [open, active]);
  const pick = (surface: Surface) => { if (menu.current) menu.current.open = false; choose(surface); };
  return <section className="side-panel" hidden={!open} data-max={maximized} aria-label={t.panel}
    style={{ "--panel-width": size.width ? size.width + "px" : undefined } as React.CSSProperties}>
    <Resizer {...size} label={t.resize} variable="--panel-width" edge="left" />
    <div className="panel-bar" data-tauri-drag-region="deep">
      <div className="panel-lead">{lead}</div>
      <button className="square panel-back" title={t.back} aria-label={t.back} onClick={panel.hide}><Icon name="left" /></button>
      <div className="panel-strip" role="tablist" aria-label={t.tabs} ref={strip}>
        {tabs.map(tab => {
          const name = names[tab] ?? t[surfaceOf(tab)];
          return <div key={tab} className="panel-tab" role="presentation" data-active={tab === active}
            onMouseDown={e => { if (e.button === 1) e.preventDefault(); }}
            onAuxClick={e => { if (e.button === 1) panel.close(tab); }}>
            <button role="tab" id={"tab-" + tab} aria-controls={"surface-" + tab} aria-selected={tab === active} tabIndex={tab === active ? 0 : -1}
              title={name} onClick={() => panel.show(tab)} onKeyDown={e => {
                if (e.key === "Delete") { e.preventDefault(); panel.close(tab); return; }
                if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
                e.preventDefault();
                const next = tabs[(tabs.indexOf(tab) + (e.key === "ArrowLeft" ? -1 : 1) + tabs.length) % tabs.length];
                panel.show(next);
                document.getElementById("tab-" + next)?.focus();
              }}><Icon name={icons[surfaceOf(tab)]} /><span className="truncate">{name}</span></button>
            <button className="tab-close" title={t.close} aria-label={t.close + " · " + name} onClick={() => panel.close(tab)}><Icon name="close" /></button>
          </div>;
        })}
      </div>
      {tabs.length > 0 && <details ref={menu} className="tools surface-menu" onToggle={e => add(e.currentTarget.open)}
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
        onKeyDown={e => {
          if (e.key !== "Escape" || !menu.current?.open) return;
          e.preventDefault();
          menu.current.open = false;
          menu.current.querySelector("summary")?.focus();
        }}>
        <summary className="square" title={t.add} aria-label={t.add}><Icon name="add" /></summary>
        <div>{adding && <SurfaceList language={language} reasons={reasons} choose={pick} focus />}</div>
      </details>}
      <div className="panel-tools">
        <button className="square panel-max" title={maximized ? t.restore : t.maximize} aria-label={maximized ? t.restore : t.maximize}
          aria-pressed={maximized} onClick={() => panel.maximize(!maximized)}><Icon name={maximized ? "shrink" : "expand"} /></button>
        {tools}
      </div>
    </div>
    {!tabs.length && open && <div className="surface-picker"><h2>{t.ask}</h2>
      <SurfaceList language={language} reasons={reasons} choose={pick} focus={panel.asked} /></div>}
    {tabs.filter(tab => seen.includes(tab)).map(tab => <div key={surfaceOf(tab)} className="panel-surface" role="tabpanel"
      id={"surface-" + tab} aria-labelledby={"tab-" + tab} hidden={!open || tab !== active}>{children(tab, open && tab === active)}</div>)}
  </section>;
}
