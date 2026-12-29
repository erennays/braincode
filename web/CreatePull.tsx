import { useEffect, useState } from "react";
import type { Language } from "./language";
import { post, type Project } from "./workspaceApi";

type Options = { source: { head: string; oid: string }; base: string };
const copy = {
  en: {
    new: "New pull request", loading: "Checking the branch on GitHub…", source: "Source", base: "Target branch",
    title: "Title", body: "Description (optional)", draft: "Create as draft", ready: "Ready for review",
    review: "Review", edit: "Edit", cancel: "Cancel", confirm: "Confirm and create PR", sending: "Creating PR…",
    warning: "This will publish the pull request on GitHub. Only pushed commits are included.",
    same: "Choose a different target branch.", success: "Pull request created", back: "All open PRs",
    stale: "Check origin and make sure your current branch and latest commit are on GitHub. Refresh to check again.",
    invalid: "Check out a branch with at least one commit.", failed: "Could not check the branch. Check GitHub access and refresh.",
    unknown: "Creation could not be confirmed. Check open PRs before retrying, then verify the target branch and write access.",
  },
  tr: {
    new: "Yeni PR", loading: "Branch GitHub’da kontrol ediliyor…", source: "Kaynak", base: "Base branch",
    title: "Başlık", body: "Açıklama (isteğe bağlı)", draft: "Draft olarak oluştur", ready: "Ready for review",
    review: "Önizle", edit: "Düzenle", cancel: "İptal", confirm: "Onayla ve PR oluştur", sending: "PR oluşturuluyor…",
    warning: "PR GitHub’da yayınlanacak. Yalnızca push edilmiş commit’ler dahil edilir.",
    same: "Farklı bir base branch seç.", success: "PR oluşturuldu", back: "Tüm açık PR’lar",
    stale: "origin’i kontrol et. Mevcut branch ve son commit GitHub’da olmalı. Tekrar kontrol etmek için yenile.",
    invalid: "En az bir commit içeren bir branch’e geç.", failed: "Branch kontrol edilemedi. GitHub erişimini kontrol edip yenile.",
    unknown: "PR’ın oluşturulduğu doğrulanamadı. Tekrar denemeden önce açık PR’ları, base branch’i ve yazma iznini kontrol et.",
  },
};

export function CreatePull({ project, repo, language, retry, close }: {
  project: Project; repo: string; language: Language; retry: number; close: () => void;
}) {
  const t = copy[language];
  const { id, chat, folder } = project;
  const [options, setOptions] = useState<Options>();
  const [base, setBase] = useState<string>();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [draft, setDraft] = useState(true);
  const [phase, setPhase] = useState<"edit" | "review" | "sending">("edit");
  const [error, setError] = useState<"invalid" | "stale" | "failed" | "unknown">();
  const [publishError, setPublishError] = useState<"stale" | "unknown">();
  const [created, setCreated] = useState<number>();
  const sending = phase === "sending";
  useEffect(() => {
    if (sending || created) return;
    const controller = new AbortController();
    setOptions(undefined);
    setPhase("edit");
    setError(undefined);
    post<Options>("github/source", { project: id, chat, folder, repo }, controller.signal, 35000)
      .then(result => { if (!controller.signal.aborted) setOptions(result); })
      .catch(e => {
        if (!controller.signal.aborted) setError(e.message === "invalid" || e.message === "stale" ? e.message : "failed");
      });
    return () => controller.abort();
  }, [id, chat, folder, repo, retry, sending, created]);

  const target = (base ?? options?.base ?? "").trim();
  async function publish() {
    if (!options || phase !== "review") return;
    setPublishError(undefined);
    setPhase("sending");
    try {
      setCreated(await post<number>("github/create", {
        project: id, chat, folder, repo, source: options.source, base: target,
        title: title.trim(), body, draft, confirmed: true,
      }, undefined, 65000));
    } catch (e) {
      setPublishError(e instanceof Error && e.message === "stale" ? "stale" : "unknown");
      setPhase("edit");
    }
  }

  return <div className="file-scroll github">
    <small>{repo}</small>
    {created ? <>
      <h3 role="status">{t.success}</h3>
      <a href={`https://github.com/${repo}/pull/${created}`} target="_blank" rel="noreferrer">#{created} {title.trim()} ↗</a>
      <p><button className="secondary" onClick={close}>{t.back}</button></p>
    </> : <div className="pr-form">
      <h3>{t.new}</h3>
      {publishError && <p role="alert">{t[publishError]}</p>}
      {error && <p role="alert">{t[error]}</p>}
      {!options ? <>
        {!error && <p role="status">{t.loading}</p>}
        <button className="secondary" onClick={close}>{t.cancel}</button>
      </> : phase === "edit" ? <>
        <div>{t.source}<code>{options.source.head} · {options.source.oid.slice(0, 8)}</code></div>
        <label>{t.base}<input value={base ?? options.base} onChange={e => setBase(e.target.value)} required /></label>
        {target === options.source.head && <small>{t.same}</small>}
        <label>{t.title}<input value={title} maxLength={256} required onChange={e => setTitle(e.target.value)} /></label>
        <label>{t.body}<textarea value={body} rows={5} maxLength={65536} onChange={e => setBody(e.target.value)} /></label>
        <label><input type="checkbox" checked={draft} onChange={e => setDraft(e.target.checked)} /> {t.draft}</label>
        <div className="pr-actions">
          <button className="secondary" onClick={close}>{t.cancel}</button>
          <button className="primary" disabled={!title.trim() || !target || target === options.source.head}
            onClick={() => { setPublishError(undefined); setPhase("review"); }}>{t.review}</button>
        </div>
      </> : <>
        <code>{options.source.head} · {options.source.oid.slice(0, 8)} → {target}</code>
        <strong>{draft ? t.draft : t.ready}</strong>
        <div className="pr-body"><b>{title.trim()}</b>{body && "\n\n" + body}</div>
        <p>{t.warning}</p>
        <div className="pr-actions">
          <button className="secondary" disabled={sending} onClick={() => setPhase("edit")}>{t.edit}</button>
          <button className="primary" disabled={sending} onClick={publish}>{sending ? t.sending : t.confirm}</button>
        </div>
      </>}
    </div>}
  </div>;
}
