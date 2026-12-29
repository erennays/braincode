import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { CreatePull } from "./CreatePull";
import type { Language } from "./language";
import { post, type Project } from "./workspaceApi";

type Check = { name: string | null; context: string | null; conclusion: string | null; status: string | null; state: string | null };
type Pull = {
  number: number; title: string; author: { login: string } | null; isDraft: boolean;
  state: string | null; body: string | null; headRefName: string | null; baseRefName: string | null;
  headRefOid: string | null; statusCheckRollup: Check[] | null;
};
type Response = { repo: string; pulls: Pull[] };
const copy = {
  en: {
    refresh: "Refresh", create: "New PR", open: "Open pull requests", empty: "No open pull requests.", draft: "Draft", back: "← All open PRs",
    loading: "Loading GitHub…", none: "No checks reported.", checks: "CI checks",
    stale: "Repository changed. Return to the list to reload.",
    invalid: "This project is not connected to GitHub. Set its origin remote to a GitHub.com address.", large: "GitHub output exceeds 1 MiB.",
    failed: "Could not load GitHub. Check your connection, gh installation, gh auth status and repository access.",
    limit: "Showing up to 30 open pull requests.",
  },
  tr: {
    refresh: "Yenile", create: "Yeni PR", open: "Açık PR’lar", empty: "Açık PR yok.", draft: "Taslak", back: "← Tüm açık PR’lar",
    loading: "GitHub yükleniyor…", none: "Henüz kontrol bildirilmedi.", checks: "CI kontrolleri",
    stale: "Depo değişti. Yenilemek için listeye dön.",
    invalid: "Bu proje GitHub’a bağlı değil. origin adresini bir GitHub.com adresi yap.", large: "GitHub çıktısı 1 MiB sınırını aşıyor.",
    failed: "GitHub yüklenemedi. Bağlantını, gh kurulumunu, gh auth status çıktısını ve depo erişimini kontrol et.",
    limit: "En fazla 30 açık PR gösteriliyor.",
  },
};
const states: Record<string, [string, string]> = {
  OPEN: ["Open", "Açık"], CLOSED: ["Closed", "Kapalı"], MERGED: ["Merged", "Birleştirildi"],
  SUCCESS: ["Passed", "Başarılı"], FAILURE: ["Failed", "Başarısız"], ERROR: ["Error", "Hata"],
  IN_PROGRESS: ["Running", "Çalışıyor"], PENDING: ["Pending", "Bekliyor"], QUEUED: ["Queued", "Sırada"],
  WAITING: ["Waiting", "Bekliyor"], NEUTRAL: ["Neutral", "Nötr"], STALE: ["Stale", "Güncel değil"],
  ACTION_REQUIRED: ["Action required", "İşlem gerekli"], STARTUP_FAILURE: ["Startup failed", "Başlatılamadı"],
  SKIPPED: ["Skipped", "Atlandı"], CANCELLED: ["Cancelled", "İptal edildi"], TIMED_OUT: ["Timed out", "Zaman aşımı"],
};

function GitHub({ project, language, retry }: { project: Project; language: Language; retry: number }) {
  const t = copy[language];
  const [selected, select] = useState<{ number: number; repo: string }>();
  const [creating, create] = useState<string>();
  const number = selected?.number;
  const [result, show] = useState<Response | { error: string }>();
  const { id, chat, folder } = project;
  useEffect(() => {
    if (creating) return;
    const controller = new AbortController();
    show(undefined);
    post<Response>("github", { project: id, chat, folder, ...selected }, controller.signal, 22000)
      .then(data => { if (!controller.signal.aborted) show(data); })
      .catch(error => { if (!controller.signal.aborted) show({ error: error.message }); });
    return () => controller.abort();
  }, [id, chat, folder, selected, retry, creating]);
  if (creating) return <CreatePull project={project} repo={creating} language={language} retry={retry}
    close={() => { show(undefined); create(undefined); }} />;
  const label = (value: string) => states[value]?.[language === "tr" ? 1 : 0] ?? value;
  const data = result && "repo" in result ? result : undefined;
  const detail = data?.pulls.find(p => p.number === number);
  return <div className="file-scroll github" key={number ?? "list"}>
    {number && <button className="pr-back" onClick={() => select(undefined)}>{t.back}</button>}
    {!result ? <p role="status">{t.loading}</p> : "error" in result ?
      <p role="alert">{result.error === "stale" ? t.stale : result.error === "invalid" ? t.invalid : result.error === "gitLimit" ? t.large : t.failed}</p> :
      <>
        <small>{result.repo}</small>
        {detail ? <>
          <h3>#{detail.number} {detail.title}</h3>
          <small>{detail.isDraft ? t.draft : label(detail.state ?? "")} · {detail.author?.login}</small>
          <code>{detail.headRefName} → {detail.baseRefName} · {detail.headRefOid?.slice(0, 8)}</code>
          <h4>{t.checks}</h4>
          {detail.statusCheckRollup?.length ? detail.statusCheckRollup.map((check, i) => {
            const state = check.conclusion || check.state || check.status || "—";
            return <div className="pr-check" key={i}><span>{check.name || check.context}</span>
              <strong data-state={state}>{label(state)}</strong></div>;
          }) : <p>{t.none}</p>}
          <div className="pr-body">{detail.body}</div>
        </> : <>
          <div className="pr-actions"><h3>{t.open}</h3>
            <button className="secondary" onClick={() => create(result.repo)}>{t.create}</button>
          </div>
          {!result.pulls.length && <p>{t.empty}</p>}
          {result.pulls.map(p => <button className="pr-item" key={p.number} onClick={() => select({ number: p.number, repo: result.repo })}>
            <small>#{p.number} · {p.author?.login} {p.isDraft && "· " + t.draft}</small>{p.title}
          </button>)}
          {result.pulls.length === 30 && <p>{t.limit}</p>}
        </>}
      </>}
  </div>;
}

export function PullPanel({ project, language }: { project: Project; language: Language }) {
  const [retry, refresh] = useState(0);
  const t = copy[language];
  return <section className="file-panel" aria-label="Pull request">
    <div className="file-bar"><Icon name="pull" /><b className="truncate">{project.name}</b>
      <button className="square" title={t.refresh} aria-label={t.refresh} onClick={() => refresh(retry + 1)}><Icon name="refresh" /></button></div>
    <GitHub project={project} language={language} retry={retry} />
  </section>;
}
