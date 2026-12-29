import { ReviewActions } from "./ReviewActions";
import { useEffect, useState, type CSSProperties } from "react";
import { Icon } from "./Icon";
import { ExternalLink } from "./ExternalLink";
import { Markdown } from "./Reply";
import { CopyText } from "./CopyText";
import { Resizer, useWidth } from "./Resizer";
import { post } from "./workspaceApi";
import { location, visible, type Source } from "./inboxData";
import type { Language } from "./language";
import { ReviewCode } from "./ReviewCode";
import "./review.css";

type Nodes<T> = { nodes: T[] };
type User = { login: string };
type Check = { name?: string; context?: string; conclusion?: string; status?: string; state?: string; detailsUrl?: string; targetUrl?: string };
type Event = { __typename?: string; author?: User; actor?: User; body?: string; createdAt: string; state?: string;
  comments?: Nodes<{ path: string; line?: number; body: string }> };
export type Commit = { oid: string; messageHeadline: string; committedDate: string; author?: { name: string } };
export type Target = Source & { number: number; issues: boolean };
export type Detail = {
  methods: string[]; mergeStateStatus?: string; number: number; state: string; title: string; author?: User; updatedAt: string; body: string; isDraft?: boolean;
  headRefName: string; baseRefName: string; headRefOid: string; changedFiles: number; additions: number; deletions: number;
  labels: Nodes<{ name: string }>; assignees: Nodes<User>; reviewRequests?: Nodes<{ requestedReviewer?: { login?: string; name?: string } }>;
  latestReviews?: Nodes<{ author?: User; state: string }>; commits?: Nodes<{ commit: Commit }>;
  timelineItems?: Nodes<Event>; comments?: Nodes<Event>; tip?: Nodes<{ commit: { statusCheckRollup?: { contexts: Nodes<Check> } } }>;
};

const names: Record<string,[string,string]> = {
  OPEN:["Open","Açık"], MERGED:["Merged","Birleştirildi"], CLOSED:["Closed","Kapalı"], APPROVED:["Approved","Onaylandı"],
  CHANGES_REQUESTED:["Changes requested","Değişiklik istendi"], COMMENTED:["Commented","Yorumlandı"], DISMISSED:["Dismissed","Kaldırıldı"],
  IssueComment:["Comment","Yorum"], ClosedEvent:["Closed","Kapatıldı"], ReopenedEvent:["Reopened","Yeniden açıldı"], MergedEvent:["Merged","Birleştirildi"],
  ReadyForReviewEvent:["Ready for review","İncelemeye hazır"], ConvertToDraftEvent:["Draft","Taslak"], Commit:["Commit","Commit"],
  SUCCESS:["Passed","Başarılı"], FAILURE:["Failed","Başarısız"], IN_PROGRESS:["Running","Çalışıyor"], PENDING:["Pending","Bekliyor"],
  ERROR:["Error","Hata"], SKIPPED:["Skipped","Atlandı"], CANCELLED:["Cancelled","İptal edildi"], QUEUED:["Queued","Sırada"],
  TIMED_OUT:["Timed out","Zaman aşımı"], NEUTRAL:["Neutral","Nötr"], ACTION_REQUIRED:["Action required","İşlem gerekli"],
};
type Props = { target: Target; language: Language; close: () => void; retry?: number; changed?: () => void };

export function ReviewPane(props: Props) {
  const width = useWidth("review.width",{ min:340, max:1400, initial:610 });
  const [max, maximize] = useState(false);
  const tr = props.language === "tr";
  return <section className="review-pane" data-full={max} style={{ "--panel-width": width.width + "px" } as CSSProperties}
    onKeyDown={e => { if (e.key === "Escape") { e.stopPropagation(); if (max) maximize(false); else props.close(); } }}>
    {!max && <Resizer {...width} label={tr ? "Panel genişliği" : "Panel width"} variable="--panel-width" edge="left" />}
    <Review {...props} maximize={() => maximize(!max)} max={max} />
  </section>;
}

export function Review({ target, language, close, retry, maximize, max, changed }: Props & { maximize?: () => void; max?: boolean }) {
  const tr = language === "tr";
  const [data, set] = useState<Detail>();
  const [error, fail] = useState("");
  const [tick, reload] = useState(0);
  const [tab, choose] = useState(0);
  const [latest, reverse] = useState(true);
  const { repo, number, issues } = target;
  const input = { ...location(target), number, issues };
  const key = JSON.stringify(input);
  useEffect(() => {
    const controller = new AbortController();
    set(undefined); fail("");
    post<Detail>("github/detail",input,controller.signal,22000).then(item => {
      if (!controller.signal.aborted) set(item);
    }).catch(e => { if (!controller.signal.aborted) fail(e.message); });
    return () => controller.abort();
  },[key,retry,tick]);
  const label = (key: string) => names[key]?.[tr ? 1 : 0] ?? key;
  const date = (value: string) => new Date(value).toLocaleString(language);
  const commits = data?.commits?.nodes.map(c => c.commit) ?? [];
  const timeline: Event[] = [...(data?.timelineItems ?? data?.comments)?.nodes ?? [], ...commits.map(c => ({
    __typename:"Commit", author:{ login:c.author?.name ?? "" }, createdAt:c.committedDate, body:c.oid.slice(0,8) + " " + c.messageHeadline,
  }))];
  const checks = data?.tip?.nodes[0]?.commit.statusCheckRollup?.contexts.nodes ?? [];
  const tabs = tr ? ["Özet","Geçmiş","Kod"] : ["Summary","Timeline","Code"];
  const command = "gh pr checkout " + number;
  return <div className="review-detail">
    <div className="review-bar">
      <button autoFocus className="square" aria-label={tr ? "Geri" : "Back"} onClick={close}><Icon name="back" /></button>
      <ExternalLink href={`https://github.com/${repo}/${issues ? "issues" : "pull"}/${number}`} language={language}>{repo} #{number} ↗</ExternalLink>
      <button className="square" aria-label={tr ? "Yenile" : "Refresh"} onClick={() => reload(tick+1)}><Icon name="refresh" /></button>
      {maximize && <button className="square" aria-label={max ? tr ? "Küçült" : "Restore" : tr ? "Büyüt" : "Maximize"} onClick={maximize}><Icon name={max ? "shrink" : "expand"} /></button>}
    </div>
    {!data ? <p role="status">{error ? error === "gitLimit" ? (tr ? "1 MiB sınırı aşıldı." : "Response exceeds 1 MiB.") :
      tr ? "GitHub yüklenemedi. Erişimi kontrol edip yenile." : "Could not load GitHub. Check access and refresh." : "GitHub…"}</p> : <>
      <div className="review-head">
        <small data-state={data.state}>{data.isDraft ? tr ? "Taslak" : "Draft" : label(data.state)}</small>
        <h2>{data.title}</h2><p>{data.author?.login} · {date(data.updatedAt)}</p>
        {!issues && <><code>{data.headRefName} → {data.baseRefName} · {data.headRefOid.slice(0,8)}</code>
          <div>{data.changedFiles} {tr ? "dosya" : "files"} · +{data.additions} −{data.deletions}</div>
          <code>{command}</code> <CopyText kind="code" text={command} language={language} /></>}
      </div>
      <ReviewActions target={target} data={data} tr={tr} refresh={() => { reload(n => n+1); changed?.(); }} />
      {!issues && <div className="review-tabs">{tabs.map((name,i) => <button key={i} aria-pressed={tab === i} onClick={() => choose(i)}>{name}</button>)}</div>}
      {(issues || tab === 0) && <>
        <p>{tr ? "Etiketler" : "Labels"} · {data.labels.nodes.map(l => l.name).join(", ") || "—"}</p>
        <p>{tr ? "Atananlar" : "Assignees"} · {data.assignees.nodes.map(a => a.login).join(", ") || "—"}</p>
        {!issues && <p>{tr ? "İnceleyenler" : "Reviewers"} · {[
          ...data.reviewRequests?.nodes.map(r => (r.requestedReviewer?.login ?? r.requestedReviewer?.name) + " · " + label("PENDING")) ?? [],
          ...data.latestReviews?.nodes.map(r => r.author?.login + " · " + label(r.state)) ?? [],
        ].join(", ") || "—"}</p>}
        <Markdown body={visible(data.body)} language={language} />
        {!issues && <><h3>{tr ? "Kontroller" : "Checks"} · {checks.length}</h3>{checks.map((c,i) => <div key={i}>
          {label(c.conclusion || c.status || c.state || "—")} · <ExternalLink href={c.detailsUrl || c.targetUrl || ""} language={language}>{c.name || c.context}</ExternalLink>
        </div>)}</>}
      </>}
      {(issues || tab === 1) && <>
        <button className="secondary" onClick={() => reverse(!latest)}>{latest ? tr ? "Önce yeni" : "Newest first" : tr ? "Önce eski" : "Oldest first"}</button>
        {timeline.sort((a,b) => (latest ? -1 : 1)*a.createdAt.localeCompare(b.createdAt)).map((e,i) => <article key={i}>
          <b>{e.author?.login ?? e.actor?.login}</b> · {label(e.state || e.__typename || "IssueComment")} <small>{date(e.createdAt)}</small>
          {e.body && visible(e.body) && <Markdown body={visible(e.body)} language={language} />}
          {e.comments?.nodes.map((c,j) => <blockquote key={j}><code>{c.path} {c.line}</code><Markdown body={visible(c.body)} language={language} /></blockquote>)}
        </article>)}
      </>}
      {tab === 2 && <ReviewCode target={target} commits={commits} tr={tr} />}
    </>}
  </div>;
}
