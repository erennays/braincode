import { Review } from "./Review";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { CreatePull } from "./CreatePull";
import type { Language } from "./language";
import { post, type Project } from "./workspaceApi";

type Pull = { number: number; title: string; author: { login: string } | null; isDraft: boolean };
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
    refresh: "Yenile", create: "Yeni PR", open: "Açık PR’lar", empty: "Açık PR yok.", draft: "Draft", back: "← Tüm açık PR’lar",
    loading: "GitHub yükleniyor…", none: "Henüz check bildirilmedi.", checks: "CI checks",
    stale: "Repo değişti. Yenilemek için listeye dön.",
    invalid: "Bu proje GitHub’a bağlı değil. origin adresini bir GitHub.com adresi yap.", large: "GitHub çıktısı 1 MiB sınırını aşıyor.",
    failed: "GitHub yüklenemedi. Bağlantını, gh kurulumunu, gh auth status çıktısını ve repo erişimini kontrol et.",
    limit: "En fazla 30 açık PR gösteriliyor.",
  },
};
function GitHub({ project, language, retry }: { project: Project; language: Language; retry: number }) {
  const t = copy[language];
  const [selected, select] = useState<{ number: number; repo: string }>();
  const [creating, create] = useState<string>();
  const [result, show] = useState<Response | { error: string }>();
  const { id, chat, folder } = project;
  useEffect(() => {
    if (creating || selected) return;
    const controller = new AbortController();
    show(undefined);
    post<Response>("github", { project: id, chat, folder }, controller.signal, 22000)
      .then(data => { if (!controller.signal.aborted) show(data); })
      .catch(error => { if (!controller.signal.aborted) show({ error: error.message }); });
    return () => controller.abort();
  }, [id, chat, folder, selected, retry, creating]);
  if (creating) return <CreatePull project={project} repo={creating} language={language} retry={retry}
    close={() => { show(undefined); create(undefined); }} />;
  if (selected) return <Review target={{ ...selected, issues:false, projects:[project] }} language={language} retry={retry} close={() => select(undefined)} />;
  return <div className="file-scroll github">
    {!result ? <p role="status">{t.loading}</p> : "error" in result ?
      <p role="alert">{result.error === "stale" ? t.stale : result.error === "invalid" ? t.invalid : result.error === "gitLimit" ? t.large : t.failed}</p> :
      <>
        <small>{result.repo}</small>
          <div className="pr-actions"><h3>{t.open}</h3>
            <button className="secondary" onClick={() => create(result.repo)}>{t.create}</button>
          </div>
          {!result.pulls.length && <p>{t.empty}</p>}
          {result.pulls.map(p => <button className="pr-item" key={p.number} onClick={() => select({ number: p.number, repo: result.repo })}>
            <small>#{p.number} · {p.author?.login} {p.isDraft && "· " + t.draft}</small>{p.title}
          </button>)}
          {result.pulls.length === 30 && <p>{t.limit}</p>}
      </>}
  </div>;
}

export function PullPanel({ project, language, repo, cancel }: { repo?: string; cancel: () => void; project: Project; language: Language }) {
  const [retry, refresh] = useState(0);
  const t = copy[language];
  return <section className="file-panel" aria-label="Pull request">
    <div className="file-bar"><Icon name="pull" /><b className="truncate">{project.name}</b>
      <button className="square" title={t.refresh} aria-label={t.refresh} onClick={() => refresh(retry + 1)}><Icon name="refresh" /></button></div>
    {repo ? <CreatePull project={project} repo={repo} language={language} retry={retry} close={cancel} />
      : <GitHub project={project} language={language} retry={retry} />}
  </section>;
}
