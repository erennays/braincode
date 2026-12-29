import { ReviewPane, type Target } from "./Review";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { readDevice, writeDevice } from "./device";
import { ago } from "./ago";
import { Icon } from "./Icon";
import { entries, defaults, filter, origins, parallel, load, type View, type Batch } from "./inboxData";
import type { Language } from "./language";
import type { Project } from "./workspaceApi";
import "./inbox.css";

const text: Record<string, [string,string]> = {
  requested: ["Needs your review","İncelemeni bekliyor"], authored: ["Authored","Oluşturdukların"], assigned: ["Assigned","Sana atananlar"], other: ["Other","Diğer"],
  OPEN: ["Open","Açık"], CLOSED: ["Closed","Kapalı"], MERGED: ["Merged","Birleştirildi"], ALL: ["All","Tümü"],
  true: ["Draft","Taslak"], false: ["Ready","Hazır"], SUCCESS: ["Passed","Başarılı"], FAILURE: ["Failed","Başarısız"], ERROR: ["Error","Hata"],
  PENDING: ["Pending","Bekliyor"], EXPECTED: ["Expected","Bekleniyor"], NONE: ["None","Yok"], APPROVED: ["Approved","Onaylandı"],
  CHANGES_REQUESTED: ["Changes requested","Değişiklik istendi"], REVIEW_REQUIRED: ["Review required","İnceleme gerekiyor"],
  createdAt: ["Created","Oluşturulma"], updatedAt: ["Updated","Güncellenme"], size: ["Size","Boyut"],
  ghLogin: ["Sign in with gh auth login.","gh auth login ile giriş yap."], ghMissing: ["Install GitHub CLI (gh).","GitHub CLI (gh) kur."],
  ghRate: ["GitHub rate limit reached. Try later.","GitHub istek sınırına ulaşıldı. Daha sonra dene."],
  git: ["Check repository access and refresh.","Depo erişimini kontrol edip yenile."],
};
const cache = new Map<string, Batch[]>();
const groups = ["requested","authored","assigned","other"];
type Saved = { name: string; view: View };
type Props = { title: string; projects: Project[]; language: Language; issues: boolean; lead: ReactNode; close: () => void };

export function Inbox({ title, projects, language, issues, lead, close }: Props) {
  const tr = language === "tr";
  const label = (key: string) => text[key]?.[tr ? 1 : 0] ?? key;
  const [selected, open] = useState<Target>();
  function back() {
    const row = document.querySelector<HTMLElement>(".inbox-row[aria-current=true]"); open(undefined);
    requestAnimationFrame(() => row?.focus());
  }
  const [view, set] = useState(defaults);
  const [menu, toggle] = useState("");
  const storage = "views." + (issues ? "issues" : "pulls");
  const [saved, save] = useState<Saved[]>(() => (readDevice(storage) as Saved[]) ?? []);
  const [name, edit] = useState("");
  const [rename, target] = useState<number>();
  function persist(next: Saved[]) {
    save(next); writeDevice(storage,next); edit(""); target(undefined);
  }
  const key = JSON.stringify([issues, view.state, projects.map(p => [p.id,p.folder])]);
  const [batches, update] = useState<Batch[]>(() => cache.get(key) ?? []);
  const [busy, wait] = useState(true);
  const [failure, fail] = useState(false);
  const [request, refresh] = useState({ more: false, key });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const old = cache.get(key) ?? [];
    const more = request.key === key && request.more;
    wait(true); fail(false); update(old);
    async function fetchAll() {
      const sources = more ? old.filter(b => b.cursor) : await origins(projects, signal);
      const result = old.filter(b => more || sources.some(s => s.repo === b.repo));
      await parallel(sources, signal, async source => {
        const index = result.findIndex(b => b.repo === source.repo);
        const previous = result[index];
        let item: Batch;
        try { item = await load(source, issues, view.state, signal, more ? previous : undefined); }
        catch (e) {
          const code = (e as Error).message;
          item = { ...(previous ?? { ...source, viewer: "", items: [] }), error: Object.hasOwn(text,code) ? code : "git" };
        }
        if (index < 0) result.push(item); else result[index] = item;
        if (!signal.aborted) update([...result]);
      });
      if (!signal.aborted) {
        cache.set(key,result);
        if (cache.size > 8) cache.delete(cache.keys().next().value!);
        update(result);
      }
    }
    void fetchAll().catch(() => { if (!signal.aborted) fail(true); }).finally(() => { if (!signal.aborted) wait(false); });
    return () => controller.abort();
  }, [key,request]);
  const all = useMemo(() => entries(batches), [batches]);
  const rows = useMemo(() => filter(all,view), [all,view]);
  const count = Object.entries(view).filter(([k,v]) => v && k !== "sort" && k !== "search" && v !== "ALL").length;
  const unique = (values: string[]) => [...new Set(values)].sort();
  function select(key: keyof View, title: string, options: string[], raw = false) {
    return <label>{title}<select value={view[key]} onChange={e => {
      if (key === "state") refresh({ more:false,key });
      set({ ...view, [key]: e.target.value });
    }}>
      {key !== "sort" && key !== "state" && <option value="">{label("ALL")}</option>}
      {unique([...options, ...(view[key] ? [view[key]] : [])]).map(v => <option key={v} value={v}>{key === "project" ?
        projects.find(p => String(p.id) === v)?.name ?? v : raw ? v : label(v)}</option>)}
    </select></label>;
  }
  const reload = tr ? "Yenile" : "Refresh";
  const backLabel = tr ? "Geri" : "Back";
  const more = batches.some(b => b.cursor);
  return <main className="inbox" id="content" tabIndex={-1} onKeyDown={e => {
    if (e.key === "Escape") { e.stopPropagation(); if (menu) toggle(""); else if (selected) back(); else close(); }
  }}>
    <header className="bar" data-tauri-drag-region="deep">{lead}<button className="square" aria-label={backLabel} onClick={selected ? back : close}><Icon name="back" /></button><h2>{title}</h2></header>
    <div className="inbox-body"><div className="inbox-list">
      <div className="inbox-tools">
        <input type="search" autoFocus placeholder={tr ? "Başlık, #, @yazar, label:ad" : "Title, #, @author, label:name"} value={view.search} onChange={e => set({ ...view, search: e.target.value })} />
        {select("sort",tr ? "Sırala" : "Sort", issues ? ["updatedAt","createdAt"] : ["updatedAt","createdAt","size"])}
        <button aria-expanded={menu === "filter"} onClick={() => toggle(menu === "filter" ? "" : "filter")}><Icon name="sliders" />{tr ? "Filtreler" : "Filters"} · {count}</button>
        <button aria-expanded={menu === "views"} onClick={() => toggle(menu === "views" ? "" : "views")}>{tr ? "Görünümler" : "Views"}</button>
        <button title={reload} aria-label={reload} disabled={busy} onClick={() => refresh({ key, more:false })}><Icon name="refresh" /></button>
      </div>
      {menu === "filter" && <div className="inbox-options">
        {select("state",tr ? "Durum" : "State", issues ? ["OPEN","CLOSED","ALL"] : ["OPEN","CLOSED","MERGED","ALL"])}
        {select("group",tr ? "İlgi" : "Involvement",issues ? groups.slice(1) : groups)}
        {select("author",tr ? "Yazar" : "Author",all.flatMap(i => i.author ? [i.author.login] : []),true)}
        {select("label",tr ? "Etiket" : "Label",all.flatMap(i => i.labels.nodes.map(l => l.name)),true)}
        {!issues && <>{select("draft",label("true"),["true","false"])}
          {select("review",tr ? "İnceleme" : "Review",["APPROVED","REVIEW_REQUIRED","CHANGES_REQUESTED","NONE"])}
          {select("check",tr ? "Kontroller" : "Checks",all.map(i => i.check))}</>}
        {select("project",tr ? "Proje" : "Project",batches.flatMap(b => b.projects.map(p => String(p.id))))}
        <button onClick={() => set({ ...defaults, state:"ALL", search:view.search, sort:view.sort })}>{tr ? "Temizle" : "Clear filters"}</button>
      </div>}
      {menu === "views" && <div className="inbox-options">
        {saved.map((s,i) => <div key={i}><button onClick={() => { refresh({ more:false,key }); set(s.view); toggle(""); }}>{s.name}</button>
          <button onClick={() => { target(i); edit(s.name); }}>{tr ? "Ad değiştir" : "Rename"}</button>
          <button onClick={() => persist(saved.filter(v => v !== s))}>{tr ? "Sil" : "Delete"}</button></div>)}
        <form onSubmit={e => { e.preventDefault(); persist(rename === undefined ? [...saved,{ name:name.trim(), view }] :
          saved.map((s,i) => i === rename ? { ...s,name:name.trim() } : s)); }}>
          <input placeholder={tr ? "Görünüm adı" : "View name"} value={name} onChange={e => edit(e.target.value)} />
          <button disabled={!name.trim()}>{tr ? "Kaydet" : "Save"}</button>
        </form>
      </div>}
      {busy && <p role="status">{tr ? "Yükleniyor…" : "Loading…"}</p>}
      {failure && <p role="alert">{label("git")}</p>}
      {batches.map(b => b.error && <p role="alert" key={b.repo}>{b.repo} · {label(b.error)}</p>)}
      {!busy && !rows.length && <p className="inbox-empty">{tr ? "Sonuç yok" : "No results"} · {title}</p>}
      {groups.map(group => {
        const list = rows.filter(r => r.group === group);
        return list.length > 0 && <section key={group}><h3>{label(group)} · {list.length}</h3>
          {list.map(r => <button className="inbox-row" key={r.repo + r.number}
            aria-current={selected?.repo === r.repo && selected.number === r.number}
            onClick={() => open({ ...r, issues })}>
            <span data-state={r.state} title={label(r.state)} aria-label={label(r.state)}><Icon name={issues ? "bug" : "pull"} /></span>
            <span><small>#{r.number}</small> {r.isDraft && label("true") + " · "}{r.title}
              {!issues && r.check !== "NONE" && <small data-state={r.check}> · {label(r.check)}</small>}
              <small className="inbox-meta">{r.author?.login} · {r.repo} {r.labels.nodes.slice(0,2).map(l => <em key={l.name}>{l.name}</em>)} {r.labels.nodes.length > 2 && "+" + (r.labels.nodes.length - 2)}</small>
            </span>
            <small>{issues ? <><Icon name="chat" /> {r.comments.totalCount}</> : <><span data-state="OPEN">+{r.additions}</span> <span data-state="CLOSED">−{r.deletions}</span></>}
              <time>{ago(Date.parse(r.updatedAt)/1000, Date.now()/1000,language)}</time></small>
          </button>)}</section>;
      })}
      {more && <button className="secondary" disabled={busy} onClick={() => refresh({ key, more:true })}>{tr ? "Daha fazla göster" : "Show more"}</button>}
    </div>
      {selected && <ReviewPane key={selected.repo + selected.number} target={selected} language={language} close={back} changed={() => refresh({ key,more:false })} />}
    </div>
  </main>;
}
