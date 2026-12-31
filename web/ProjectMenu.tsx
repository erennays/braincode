import { useRef, useState } from "react";
import { ProjectBadge } from "./Badge";
import { Icon } from "./Icon";
import { standalone } from "./standalone";
import type { Color } from "./projectColors";
import type { Project } from "./workspaceApi";
import type { Language } from "./language";
import { workspaceCopy } from "./workspaceCopy";

export function ProjectMenu({ language, projects, selected, pending, choose, edit, pin, show, accents, busy }: {
  pending: number; language: Language; projects: Project[]; selected?: Project; choose: (id?: number) => void;
  edit: (id: number) => void; pin: (project: Project) => void; show: (kind: "group" | "add") => void;
  accents: Record<number, Color>; busy: boolean;
}) {
  const t = workspaceCopy[language];
  const title = selected ? (language === "tr" ? "Gösterilen: " : "Showing ") + selected.name : t.projects;
  const menu = useRef<HTMLDivElement>(null);
  const [query, search] = useState("");
  const lower = (s: string) => s.toLocaleLowerCase(language);
  const matches = projects.filter(p => lower(p.name).includes(lower(query.trim())));
  function close() { menu.current?.hidePopover(); }
  return <>
    <button className="square add-project" title={title} aria-label={pending ? title + (language === "tr" ? " · Yanıt bekleyen " : " · Waiting ") + pending : title} disabled={busy}
      popoverTarget="project-menu" onClick={event => {
        const box = event.currentTarget.getBoundingClientRect();
        const node = menu.current!;
        node.style.top = box.bottom + 4 + "px";
        node.style.left = Math.max(8, Math.min(box.left, window.innerWidth - 298)) + "px";
        search("");
      }}>{selected ? <ProjectBadge {...selected} color={accents[selected.id]} /> : <Icon name="folder" />}
      {pending > 0 && <small>{pending}</small>}</button>
    <div popover="auto" id="project-menu" ref={menu} onToggle={e => {
      if (e.newState === "open") menu.current?.querySelector("input")?.focus();
    }} onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-choice]"));
      const index = rows.findIndex(row => row === event.target);
      if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
        rows[0]?.click();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const next = event.key === "ArrowDown" ? index + 1 : index < 0 ? rows.length - 1 : index - 1;
        (rows[next] ?? event.currentTarget.querySelector("input"))?.focus();
      }
    }}>
      <label><Icon name="search" /><input placeholder={t.searchProjects} aria-label={t.searchProjects}
        value={query} onChange={e => search(e.target.value)} /></label>
      <div className="project-options">
        {!query.trim() && <>
          <button data-choice onClick={() => { close(); show("add"); }}><Icon name="open" />{t.add}</button>
          <button data-choice onClick={() => { close(); show("group"); }}><Icon name="layers" />{t.group}</button>
          <button data-choice aria-pressed={!selected} onClick={() => { close(); choose(); }}>
            <span className="menu-badge"><Icon name="folder" />{!selected && <Icon name="check" />}</span>{t.allProjects}
          </button>
        </>}
        {matches.map(p => <div key={p.id}>
          <button data-choice title={p.folder} aria-pressed={p.id === selected?.id} onClick={() => { close(); choose(p.id); }}>
            <span className="menu-badge"><ProjectBadge {...p} color={accents[p.id]} />
              {p.id === selected?.id && <Icon name="check" />}</span><span className="truncate">{p.name}</span>
          </button>
          {p.id !== standalone && <>
            <button aria-label={t.edit} title={t.edit} onClick={() => { close(); edit(p.id); }}><Icon name="gear" /></button>
            <button aria-label={p.pinned ? t.unpin : t.pin} title={p.pinned ? t.unpin : t.pin}
              aria-pressed={p.pinned} onClick={() => { close(); pin(p); }}><Icon name="pin" /></button>
          </>}
        </div>)}
        {!matches.length && query.trim() && <small>{t.noProjectsFound}</small>}
      </div>
    </div>
  </>;
}
