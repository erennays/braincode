import { choices, colors, type Color } from "./projectColors";
import type { Language } from "./language";
import { standalone } from "./standalone";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";
import { browse, post, type Action, type MessageHit, type Project, type Selection, type Snapshot } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";

type Text = typeof workspaceCopy.en;

const CloneForm = lazy(async () => ({ default: (await import("./lazy")).CloneForm }));

export function FolderField({ text, value, set, required, id = "folder" }: {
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

export type Run = (action: Action, selection?: Selection, target?: MessageHit, step?: number, created?: (id: number) => void) => Promise<boolean>;

export function MoveChat({ text, run, project, choices }: { text: Text; run: Run; project: Project; choices: Project[] }) {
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
    {project.id === standalone ? <small>{target?.folder}</small> : same ? <p>{text.same}</p> : <div key={id}>
      <label className="sharing"><input type="radio" name="folder" value="keep" defaultChecked />{text.keep}</label>
      <small>{project.folder}</small>
      <label className="sharing"><input type="radio" name="folder" value="target" />{text.useTarget}</label>
      <small>{target?.folder}</small>
    </div>}
    <p>{text.noFiles}</p>
    <div className="form-buttons"><button className="primary" disabled={!target}>{text.move}</button></div>
  </form>;
}

export function ProjectForm({ kind, source, state, project, text, run, close, language = "en", mark, inline = false, busy = false }: {
  close?: () => void; language?: Language; mark?: (id: number, color: Color) => void;
  source?: import("./Palette").Source;
  kind: "group" | "root" | "add" | "edit" | "createProject"; state: Snapshot; project?: Project; text: Text; run: Run; inline?: boolean; busy?: boolean;
}) {
  const group = kind === "group";
  const editing = kind === "edit";
  const adding = kind === "add" || kind === "createProject";
  const nameId = inline ? "first-name" : "name";
  const folders = state.projects.filter(p => !p.archived && p.id !== standalone);
  const suggested = folders.find(item => item.shared);
  const [vault, setVault] = useState<string>();
  const [color, setColor] = useState<Color>();
  const picks = new Map<string, string>();
  if (vault) picks.set(vault, "Brain");
  if (suggested && !picks.has(suggested.folder)) picks.set(suggested.folder, suggested.name);
  for (const p of folders) if (!picks.has(p.folder)) picks.set(p.folder, p.name);
  const [customName, setName] = useState(editing ? project!.name : group ? "" : undefined);
  const [folder, setFolder] = useState(kind === "root" ? state.root ?? "" : editing ? project!.folder : group ? (project?.shared ? project.folder : suggested?.folder ?? "") : "");
  useEffect(() => {
    if (!group) return;
    const controller = new AbortController();
    void post<{ vault: string | null }>("brain", { action: "status" }, controller.signal)
      .then(({ vault }) => { if (vault) { setVault(vault); setFolder(current => current || vault); } })
      .catch(() => {});
    return () => controller.abort();
  }, [group]);
  const [existing, setExisting] = useState(kind !== "createProject");
  const [shared, setShared] = useState(editing ? project!.shared : group);
  const duplicate = group && !shared && state.projects.some(p => p.folder === folder.trim());
  const leaf = folder.trim().split(/[\\/]/).filter(Boolean).at(-1);
  const name = customName ?? (existing && leaf && !/^(~|[A-Za-z]:|\.{1,2})$/.test(leaf) ? Array.from(leaf).slice(0, 100).join("") : "");
  const [clone, cloning] = useState(source === "url" || source === "github");
  return <div className="project-form">
    {adding && !source && <div className="modes">
      <button type="button" aria-pressed={!clone && existing} onClick={() => { cloning(false); setExisting(true); }}>
        <Icon name="open" />{text.open}
      </button>
      <button type="button" aria-pressed={!clone && !existing} onClick={() => { cloning(false); setExisting(false); }}>
        <Icon name="add" />{text.createProject}
      </button>
      <button type="button" aria-pressed={clone} onClick={() => cloning(true)}><Icon name="download" />{text.clone}</button>
    </div>}
    {clone ? <Suspense><CloneForm source={source} text={text} run={run} /></Suspense> : <form className="project-form" data-draft={kind === "root" && folder.trim() !== (state.root ?? "")} onSubmit={e => {
    e.preventDefault();
    if (kind === "root") void run({ type: "root", folder: folder.trim() || null });
    else if (editing) void run({ type: "edit", name, folder: folder.trim(), shared });
    else void run({ type: "add", name, init: source === "createProject", folder: existing ? folder.trim() : null, shared: existing && shared },
      undefined, undefined, undefined, id => { if (color) mark?.(id, color); });
  }}>
    {group && <>
      <p>{text.groupInfo}</p>
      <label htmlFor={nameId}>{text.groupName}</label>
      <input id={nameId} required maxLength={100} placeholder={text.groupExample} value={name} onChange={e => setName(e.target.value)} />
    </>}
    {existing && <FolderField text={group ? { ...text, folder: text.workingFolder } : text} value={folder} set={setFolder}
      id={inline ? "first-folder" : "folder"} required={kind !== "root"} />}
    {!group && kind !== "root" && <>
      <label htmlFor={nameId}>{text.name}</label>
      <input id={nameId} required maxLength={100} value={name} onChange={e => setName(e.target.value)} />
    </>}
    {!existing && <small>{text.rootLabel} · {state.root ?? text.managed}</small>}
    {group && <>
      {picks.size > 0 && <><small>{text.quickFolders}</small>
        <div className="folder-picks">{Array.from(picks, ([path, label]) =>
          <button type="button" key={path} title={path} aria-pressed={folder === path} onClick={() => setFolder(path)}>
            <Icon name="layers" /><span className="truncate">{label}</span><code className="truncate">{path}</code>
          </button>)}</div></>}
      <label className="group-share"><input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} />
        <span>{text.groupShare}<small>{text.groupHint}</small></span>
      </label>
      {duplicate && <p role="alert">{text.duplicate}</p>}
      <div>{text.groupColor}</div>
      <div className="group-colors">
        <button type="button" aria-pressed={!color} onClick={() => setColor(undefined)}>{text.noColor}</button>
        {choices.map(c => <button type="button" key={c} aria-label={colors[c][language]} title={colors[c][language]}
          aria-pressed={color === c} data-accent={c} onClick={() => setColor(c)} />)}
      </div>
    </>}
    {!group && kind !== "root" && existing && <label className="sharing">
      <input type="checkbox" checked={shared} onChange={e => setShared(e.target.checked)} />{text.shared}
    </label>}
    <div className="form-buttons">
      {kind === "root" && <button type="button" onClick={() => setFolder("")}>{text.reset}</button>}
      {group && <button type="button" className="secondary" onClick={close}>{text.cancel}</button>}
      <button className="primary" disabled={busy || (group && (!name.trim() || !folder.trim() || duplicate))}>{group ? text.createGroup : adding ? (existing ? text.add : text.create) : text.save}</button>
    </div>
  </form>} </div>;
}

export function Modal({ title, children, close, text, locked, tools, className }: {
  className?: string;
  tools?: ReactNode;
  locked: boolean;
  title: string; children: ReactNode; close: () => void; text: Text;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    (dialog.querySelector<HTMLInputElement>("input:not([type=checkbox])") ?? (dialog.tabIndex < 0 ? dialog : null))?.focus();
    return () => dialog.close();
  }, []);
  return <dialog className={["workspace-dialog", className].filter(Boolean).join(" ")} ref={ref} tabIndex={tools ? -1 : undefined} aria-labelledby="modal-title" onCancel={event => { event.preventDefault(); if (!locked) close(); }}>
    <div className="row">
      <h2 id="modal-title">{title}</h2>
      {tools}
      <button className="square" aria-label={text.close} disabled={locked} onClick={close}><Icon name="close" /></button>
    </div>
    {children}
  </dialog>;
}
