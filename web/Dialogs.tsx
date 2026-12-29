import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { browse, post, searchMessages, type Action, type Chat, type MessageHit, type Project, type Selection, type Snapshot } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";

type Text = typeof workspaceCopy.en;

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

export type Run = (action: Action, selection?: Selection, target?: MessageHit, step?: number) => Promise<boolean>;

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

export function ProjectForm({ kind, state, project, text, run, inline = false, busy = false }: {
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
  return <form className="project-form" data-draft={kind === "root" && folder.trim() !== (state.root ?? "")} onSubmit={e => {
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

export function Modal({ title, children, close, text, locked }: {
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

export function MessageMatches({ query, language, chats, empty, onSelect }: {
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
