import { useState } from "react";
import type { Language } from "./language";
import { Bulk, type Batch } from "./Bulk";
import type { Chat, Project } from "./workspaceApi";
import { Icon } from "./Icon";
import { workspaceCopy } from "./workspaceCopy";
import "./labels.css";

type Labels = Record<number, string[]>;
const key = "braincode.labels";

export function normalizeLabel(text: string, language: Language) {
  const value = text.normalize("NFC").toLocaleLowerCase(language).replace(/[\s-]+/gu, "-").replace(/^-/, "");
  return Array.from(value).slice(0, 24).join("").replace(/-$/, "");
}

function load(): Labels {
  const labels: Labels = {};
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? "{}");
    for (const [id, values] of Object.entries(data)) {
      if (/^[1-9]\d*$/.test(id) && Array.isArray(values)) {
        labels[Number(id)] = [...new Set(values.filter(value =>
          typeof value === "string" && value.length > 0 && value.length <= 48))];
      }
    }
  } catch { /* Ignore invalid or unavailable local preferences. */ }
  return labels;
}

export function changeLabels(labels: Labels, ids: number[], value: string, add: boolean): Labels {
  const next = { ...labels };
  for (const id of ids) {
    const set = new Set(labels[id]);
    if (add) set.add(value);
    else set.delete(value);
    if (set.size) next[id] = [...set];
    else delete next[id];
  }
  return next;
}

export function useLabels() {
  const [labels, setLabels] = useState(load);
  const [temporary, setTemporary] = useState(false);
  function save(next: Labels) {
    setLabels(next);
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setTemporary(false);
    } catch { setTemporary(true); }
  }
  return { labels, save, temporary };
}

export function labelChoices(chats: Chat[], labels: Labels) {
  return [...new Set(chats.flatMap(chat => labels[chat.id] ?? []))].sort();
}

export function LabelText({ values }: { values?: string[] }) {
  if (!values?.length) return null;
  const text = values.map(value => "#" + value).join(" ");
  return <small className="label-text truncate" title={text}>{text}</small>;
}

export function LabelEditor({ projects, apply, language, project, allChats, current, labels, save, temporary }: ReturnType<typeof useLabels> & {
  projects: Project[]; apply: Batch; language: Language; project: number | null; allChats: Chat[]; current?: number;
}) {
  const t = workspaceCopy[language];
  const [all, expand] = useState(false);
  const chats = all ? allChats : allChats.filter(c => c.project === project);
  const names = new Map(projects.map(p => [p.id, p.name]));
  const [selected, select] = useState<number[]>(current ? [current] : []);
  const [input, edit] = useState("");
  const normalized = normalizeLabel(input, language);
  const choices = labelChoices(chats, labels);
  const count = (label: string) => selected.filter(id => labels[id]?.includes(label)).length;
  const canAdd = (label: string) => !!label && count(label) < selected.length;
  function change(label: string, add: boolean) {
    save(changeLabels(labels, selected, label, add));
    if (add) edit("");
  }
  return <div className="label-editor">
    {projects.length > 1 && <label className="sharing">
      <input className="all-projects" type="checkbox" checked={all} onChange={event => {
        expand(event.target.checked);
        if (!event.target.checked) select(allChats.filter(c => c.project === project && selected.includes(c.id)).map(c => c.id));
      }} />
      {language === "tr" ? "Tüm projeler" : "All projects"}
    </label>}
    <div className="row">
      <small aria-live="polite">{t.selectedChats} · {selected.length}/{chats.length}</small>
      <button className="select-all" onClick={() => select(selected.length === chats.length ? [] : chats.map(c => c.id))}>
        {selected.length === chats.length ? t.clearSelection : t.selectAll}
      </button>
    </div>
    <div className="label-chats">
      {chats.map(chat => <label key={chat.id} title={chat.title}>
        <input type="checkbox" checked={selected.includes(chat.id)} onChange={e =>
          select(e.target.checked ? [...selected, chat.id] : selected.filter(id => id !== chat.id))} />
        <span className="truncate">{all && <small>{names.get(chat.project)} / </small>}{chat.title}</span><LabelText values={labels[chat.id]} />
      </label>)}
    </div>
    <Bulk language={language} projects={projects} items={chats.filter(c => selected.includes(c.id))} apply={apply} select={select} />
    <form onSubmit={event => { event.preventDefault(); if (canAdd(normalized)) change(normalized, true); }}>
      <label htmlFor="label-name">{t.newLabel}</label>
      <div className="path-input">
        <input id="label-name" autoComplete="off" value={input} maxLength={128} onChange={event => edit(event.target.value)} />
        <button className="primary" disabled={!canAdd(normalized)}>{t.addLabel}</button>
      </div>
      <small aria-live="polite">{normalized ? "#" + normalized : t.labelHint}</small>
    </form>
    {choices.length > 0 && <div className="label-options">
      {choices.map(label => <div className="row" key={label}>
        <span className="truncate" title={label}>#{label}</span>
        <small>{count(label)}/{selected.length}</small>
        <button className="square label-add" title={t.addLabel} aria-label={t.addLabel + " " + label}
          disabled={!canAdd(label)} onClick={() => change(label, true)}><Icon name="add" /></button>
        <button className="square label-remove" title={t.removeLabel} aria-label={t.removeLabel + " " + label}
          disabled={!count(label)} onClick={() => change(label, false)}><Icon name="close" /></button>
      </div>)}
    </div>}
    {temporary && <p role="alert">{t.temporaryLabels}</p>}
  </div>;
}
