import { useState, type ComponentProps } from "react";
import { CardMenu } from "./CardMenu";
import { readDevice, writeDevice } from "./device";
import { Icon } from "./Icon";
import { defaults, filterCount, issueSorts, savedViews, sortKeys, type Batch, type Entry, type Saved, type View } from "./inboxData";

type SymbolName = ComponentProps<typeof Icon>["name"];
type Context = { tr: boolean; issues: boolean; view: View; set: (view: View) => void };
type Filters = Context & { all: Entry[]; batches: Batch[]; label: (value: string) => string };
type Field = { key: keyof View; title: string; icon: SymbolName; values: string[]; display?: (id: string) => string };
const unique = (values: string[]) => [...new Set(values)].sort();
const sortIcons: SymbolName[] = ["pull", "chat", "clock", "up", "down", "expand", "shrink"];

function FilterMenu({ tr, issues, all, batches, view, set, label }: Filters) {
  const [field, choose] = useState<keyof View>();
  const [query, search] = useState("");
  const projects = batches.flatMap(b => b.projects);
  const fields: Field[] = [
    { key: "state", title: tr ? "Durum" : "State", icon: "issue", values: issues ? ["OPEN","CLOSED","ALL"] : ["OPEN","CLOSED","MERGED","ALL"] },
    { key: "group", title: tr ? "Katılım" : "Involvement", icon: "layers", values: [...issues ? [] : ["requested"], "authored","assigned","other"] },
    { key: "author", title: tr ? "Yazar" : "Author", icon: "compose", values: unique(all.flatMap(i => i.author ? [i.author.login] : [])), display: id => id },
    { key: "label", title: tr ? "Label" : "Labels", icon: "tag", values: unique(all.flatMap(i => i.labels.nodes.map(l => l.name))), display: id => id },
  ];
  if (!issues) fields.push(
    { key: "draft", title: "Draft", icon: "note", values: ["true","false"] },
    { key: "review", title: "Review", icon: "chat", values: ["APPROVED","REVIEW_REQUIRED","CHANGES_REQUESTED","NONE"] },
    { key: "check", title: "Checks", icon: "check", values: unique(all.map(i => i.check)) },
  );
  fields.push({ key: "project", title: tr ? "Proje" : "Project", icon: "folder", values: projects.map(p => String(p.id)),
    display: id => projects.find(p => String(p.id) === id)?.name ?? id });
  const current = fields.find(f => f.key === field);
  function name(f: Field, value: string) {
    return value ? (f.display ?? label)(value) : label("ALL");
  }
  return <div className="filter-columns">
    <div>
      {fields.map(f => <button key={f.key} data-stay data-field={f.key} aria-expanded={field === f.key} onClick={() => { choose(f.key); search(""); }}>
        <Icon name={f.icon} />{f.title}<small className="truncate">{name(f, view[f.key])}</small><Icon name="right" /></button>)}
      {filterCount(view) > 0 && <button onClick={() => set({ ...defaults, search: view.search, sort: view.sort, source: view.source })}>
        <Icon name="clear" />{tr ? "Filtreleri temizle" : "Clear filters"}</button>}
    </div>
    {current && <div key={current.key} className="filter-values">
      <button data-stay autoFocus={current.values.length <= 10} onClick={e => {
        const origin = e.currentTarget.closest(".filter-columns")?.querySelector<HTMLButtonElement>(`[data-field="${field}"]`);
        choose(undefined); search(""); requestAnimationFrame(() => origin?.focus());
      }}><Icon name="left" />{tr ? "Geri" : "Back"} · {current.title}</button>
      {current.values.length > 10 && <input autoFocus type="search" placeholder={tr ? "Ara…" : "Search…"} aria-label={current.title}
        value={query} onChange={e => search(e.target.value)} />}
      {[...current.key === "state" ? [] : [""], ...current.values].filter(v => name(current,v).toLowerCase().includes(query.trim().toLowerCase())).map(v =>
        <button key={v} onClick={() => set({ ...view, [current.key]: v })}><span className="truncate">{name(current,v)}</span>
          {view[current.key] === v && <Icon name="check" />}</button>)}
    </div>}
  </div>;
}

function Views({ tr, issues, view, set }: Context) {
  const storage = "views." + (issues ? "issues" : "pulls");
  const [saved, save] = useState(() => savedViews(readDevice(storage), issues));
  const [name, edit] = useState("");
  const [at, target] = useState<number>();
  function persist(next: Saved[]) {
    save(next); writeDevice(storage,next); edit(""); target(undefined);
  }
  if (at !== undefined) return <form className="save-view" data-stay onSubmit={e => {
    e.preventDefault();
    if (name.trim()) persist(at === -1 ? [...saved, { name: name.trim(), view }] :
      saved.map((s,i) => i === at ? { ...s, name: name.trim() } : s));
  }}>
    <input autoFocus required maxLength={256} placeholder={tr ? "Görünüm adı" : "View name"} value={name} onChange={e => edit(e.target.value)} />
    <button disabled={!name.trim()}>{tr ? "Kaydet" : "Save"}</button>
  </form>;
  return <>
    {saved.map((s,i) => <div key={i} className="card-split">
      <button onClick={() => set(s.view)}><span className="truncate">{s.name}</span></button>
      <button className="square" data-stay aria-label={tr ? "Ad değiştir" : "Rename"} onClick={() => { target(i); edit(s.name); }}><Icon name="edit" /></button>
      <button className="square" data-stay aria-label={tr ? "Sil" : "Delete"} onClick={() => persist(saved.filter(v => v !== s))}><Icon name="trash" /></button>
    </div>)}
    <button data-stay onClick={() => target(-1)}><Icon name="add" />{tr ? "Geçerli görünümü kaydet…" : "Save current view…"}</button>
  </>;
}

export function InboxTools(props: Filters & { busy: boolean; reload: () => void }) {
  const { tr, issues, view, set, batches, label, busy, reload } = props;
  const count = filterCount(view);
  const title = tr ? "Sırala" : "Sort";
  const filters = tr ? "Filtreler" : "Filters";
  const views = tr ? "Görünümler" : "Views";
  const refresh = tr ? "Yenile" : "Refresh";
  const hint = issues ? (tr ? "Issue ara" : "Search issues") : tr ? "Pull request ara ya da label:bug" : "Search pull requests or label:bug";
  return <div className="inbox-tools">
    <label><Icon name="search" /><input type="search" autoFocus={matchMedia("(pointer:fine)").matches} placeholder={hint} aria-label={hint}
      maxLength={2048} value={view.search} onChange={e => set({ ...view, search: e.target.value })} /></label>
    <div><CardMenu label={title} trigger={<><Icon name="swap" />{title}</>}>
      {(issues ? issueSorts : sortKeys).map(key => <button key={key} onClick={() => set({ ...view, sort: key })}>
        <Icon name={sortIcons[sortKeys.indexOf(key)]} />{label(key)}{view.sort === key && <Icon name="check" />}</button>)}
    </CardMenu></div>
    <div><CardMenu label={filters} trigger={<><Icon name="sliders" />{filters}{count ? " · " + count : ""}</>}>
      <FilterMenu {...props} />
    </CardMenu></div>
    <div><CardMenu label={views} trigger={<><Icon name="layers" />{views}<Icon name="down" /></>}>
      <Views {...props} />
    </CardMenu></div>
    <div><CardMenu label={tr ? "Kaynak" : "Source"} trigger={<><Icon name="branch" /><span className="truncate">{view.source || label("ALL")}</span></>}>
      {["", ...unique(batches.map(b => b.repo))].map(repo => <button key={repo} onClick={() => set({ ...view, source: repo })}>
        <Icon name={repo ? "branch" : "globe"} /><span className="truncate">{repo || label("ALL")}</span>
        {view.source === repo && <Icon name="check" />}</button>)}
    </CardMenu></div>
    <button className="square" title={refresh} aria-label={refresh} disabled={busy} onClick={reload}><Icon name="refresh" /></button>
  </div>;
}
