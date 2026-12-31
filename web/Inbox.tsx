import { ReviewPane, type Target } from "./Review";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { InboxTools } from "./InboxTools";
import { ago } from "./ago";
import { Icon } from "./Icon";
import { entries, defaults, filter, filterCount, origins, parallel, load, type Batch } from "./inboxData";
import type { Language } from "./language";
import type { Project } from "./workspaceApi";
import "./inbox.css";

const text: Record<string, [string,string]> = {
  requested: ["Needs your review","Review’unu bekliyor"], authored: ["Authored","Oluşturdukların"], assigned: ["Assigned","Sana atananlar"], other: ["Other","Diğer"],
  OPEN: ["Open","Açık"], CLOSED: ["Closed","Kapalı"], MERGED: ["Merged","Merged"], ALL: ["All","Tümü"],
  true: ["Draft","Draft"], false: ["Ready","Hazır"], SUCCESS: ["Passed","Başarılı"], FAILURE: ["Failed","Başarısız"], ERROR: ["Error","Hata"],
  PENDING: ["Pending","Bekliyor"], EXPECTED: ["Expected","Bekleniyor"], NONE: ["None","Yok"], APPROVED: ["Approved","Approved"],
  CHANGES_REQUESTED: ["Changes requested","Changes requested"], REVIEW_REQUIRED: ["Review required","Review gerekiyor"],
  ready: ["Merge readiness","Merge hazırlığı"], waiting: ["Waiting on me","Bende bekleyen"],
  createdAt: ["Newest","En yeni"], updatedAt: ["Recently updated","Yakın zamanda güncellenen"], size: ["Largest","En büyük"],
  oldest: ["Oldest","En eski"], smallest: ["Smallest","En küçük"],
  ghLogin: ["Sign in with gh auth login.","gh auth login ile giriş yap."], ghMissing: ["Install GitHub CLI (gh).","GitHub CLI (gh) kur."],
  ghRate: ["GitHub rate limit reached. Try later.","GitHub istek sınırına ulaşıldı. Daha sonra dene."],
  git: ["Check repository access and refresh.","Repo erişimini kontrol edip yenile."],
};
const cache = new Map<string, Batch[]>();
type Props = { title: string; projects: Project[]; language: Language; issues: boolean; lead: ReactNode;
  selected?: Target; open: (target: Target) => void; sidebar: boolean; back: () => void };

export function Inbox({ title, projects, language, issues, lead, back, selected, open, sidebar }: Props) {
  const tr = language === "tr";
  const label = (key: string) => text[key]?.[tr ? 1 : 0] ?? key;
  const [view, set] = useState(defaults);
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
  const constrained = !!view.search.trim() || !!view.source || filterCount(view) > 0;
  const reload = () => refresh({ key, more:false });
  const backLabel = tr ? "Geri" : "Back";
  const more = batches.some(b => b.cursor);
  const connected = batches.reduce((total, b) => total + b.projects.length, 0);
  const empty = issues ? (tr ? "Issue yok" : "No issues") : (tr ? "Pull request yok" : "No pull requests");
  return <main className="inbox" id="content" tabIndex={-1} onKeyDown={e => {
    if (e.key === "Escape" && !e.defaultPrevented) { e.stopPropagation(); back(); }
  }}>
    <header className="bar" data-tauri-drag-region="deep">{lead}
      {!sidebar && <button className="square" aria-label={backLabel} onClick={back}><Icon name="back" /></button>}<h2 aria-current="page">{title}</h2></header>
    <div className="inbox-body"><div className="inbox-list">
      <InboxTools {...{ tr, issues, view, set, batches, all, label, busy, reload }} />
      <div className="inbox-caption">GitHub · github.com · {connected} {tr ? "proje" : "projects"}</div>
      {failure && <p role="alert">{label("git")}</p>}
      {batches.map(b => b.error && <p role="alert" key={b.repo}>{b.repo} · {label(b.error)}</p>)}
      {busy && <div role="status" className="inbox-loading" aria-label={tr ? "Yükleniyor…" : "Loading…"}><i /><i /><i /></div>}
      {!busy && !failure && !batches.some(b => b.error) && !rows.length && <div className="inbox-empty">
        <svg viewBox="0 0 120 50" width="120" fill="none" stroke="currentColor" aria-hidden="true">
          {issues ? <><circle cx="60" cy="25" r="20" /><circle cx="60" cy="25" r="5" /></> :
            <><circle cx="7" cy="40" r="5" /><circle cx="113" cy="40" r="5" /><path d="M12 40h96M30 40Q30 12 55 12" />
              <circle cx="60" cy="12" r="5" /><path strokeDasharray="3 4" d="M65 12Q90 12 90 40" /></>}
        </svg>
        <h2>{constrained ? (tr ? "Filtrelere uyan sonuç yok" : "No matching results") : empty}</h2>
        {!constrained && <p>{issues ? (tr ? "Bu çalışma alanındaki tüm projelerin issue’ları burada görünür." : "Issues from every project in this workspace appear here.")
          : (tr ? "Bu çalışma alanındaki tüm projelerin pull request’leri burada görünür." : "Pull requests from every project in this workspace appear here.")}</p>}
        <button className="secondary" onClick={() => constrained ? set(defaults) : reload()}><Icon name={constrained ? "clear" : "refresh"} />
          {constrained ? (tr ? "Filtreleri temizle" : "Clear filters") : (tr ? "Tekrar kontrol et" : "Check again")}</button>
      </div>}
      <section>
          {rows.map(r => <button className="inbox-row" key={r.repo + r.number}
            aria-current={selected?.repo === r.repo && selected.number === r.number}
            onClick={() => open({ ...r, issues })}>
            <span data-state={r.state} title={label(r.state)} aria-label={label(r.state)}><Icon name={issues ? "issue" : "pull"} /></span>
            <span><small>#{r.number}</small> {r.isDraft && label("true") + " · "}{r.title}
              {!issues && r.check !== "NONE" && <small data-state={r.check}> · {label(r.check)}</small>}
              <small className="inbox-meta">{r.author?.login} · {r.repo} · {label(r.group)} {r.labels.nodes.slice(0,2).map(l => <em key={l.name}>{l.name}</em>)} {r.labels.nodes.length > 2 && "+" + (r.labels.nodes.length - 2)}</small>
            </span>
            <small>{issues ? <><Icon name="chat" /> {r.comments.totalCount}</> : <><span data-state="OPEN">+{r.additions}</span> <span data-state="CLOSED">−{r.deletions}</span></>}
              <time>{ago(Date.parse(r.updatedAt)/1000, Date.now()/1000,language)}</time></small>
          </button>)}
      </section>
      {more && <button className="secondary" disabled={busy} onClick={() => refresh({ key, more:true })}>{tr ? "Daha fazla göster" : "Show more"}</button>}
    </div>
      {selected && <ReviewPane key={selected.repo + selected.number} target={selected} language={language} close={back} changed={() => refresh({ key,more:false })} />}
    </div>
  </main>;
}
