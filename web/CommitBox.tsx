import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { post, type Project } from "./workspaceApi";

export type GitAction =
  | { type: "stage" | "unstage"; path?: string }
  | { type: "commit"; message: string; all: boolean; reviewed?: string[] }
  | { type: "push" };
type Outcome = { ok: boolean; output: string };

const copy = {
  en: {
    review: "Commit all changes?", cancel: "Cancel", reviewHint: "No files were staged. This includes untracked files and files hidden by the filter.",
    placeholder: "What changed?", commit: "Commit staged", commitAll: "Commit everything", push: "Push", publish: "Publish branch",
    busy: "Working…", committed: "Committed.", pushed: "Pushed.", conflict: "Resolve conflicts and stage those files first.",
    failed: "Git could not finish. Refresh to see the current state.", timeout: "Git did not finish in two minutes. Refresh before trying again.",
  },
  tr: {
    review: "Tüm değişiklikler commit’lensin mi?", cancel: "Vazgeç", reviewHint: "Dosya seçmedin. Takip edilmeyen dosyalar ve filtreyle gizlenenler de dahil edilecek.",
    placeholder: "Ne değişti?", commit: "Hazırlananları commit’le", commitAll: "Hepsini commit’le", push: "Gönder", publish: "Dalı yayınla",
    busy: "Çalışıyor…", committed: "Commit atıldı.", pushed: "Gönderildi.", conflict: "Önce çakışmaları çöz ve o dosyaları hazırla.",
    failed: "Git işlemi tamamlanamadı. Son durumu görmek için yenile.", timeout: "Git iki dakikada bitmedi. Tekrar denemeden önce yenile.",
  },
};

/** A message being written survives closing the tab or changing the conversation. */
const messages = new Map<string, string>();

/** Runs one Git write at a time and keeps the message Git printed when it refuses. */
export function useGitActions(project: Project, language: Language, done: () => void) {
  const t = copy[language];
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  async function act(action: GitAction) {
    if (busy) return false;
    setBusy(true);
    setNote(undefined);
    let ok = false;
    try {
      const result = await post<Outcome>("git/write", { project: project.id, chat: project.chat, folder: project.folder, action }, undefined, 130_000);
      ok = result.ok;
      if (!ok) setNote({ ok, text: result.output || t.failed });
      else if (action.type === "commit") setNote({ ok, text: t.committed });
      else if (action.type === "push") setNote({ ok, text: t.pushed });
    } catch (error) {
      const code = (error as Error).message;
      setNote({ ok: false, text: code === "gitTimeout" ? t.timeout : t.failed });
    }
    setBusy(false);
    done();
    return ok;
  }
  return { act, busy, note };
}

export function CommitBox({ language, staged, paths, conflicts, ahead, publish, act, busy, note, folder, focus, focused }: ReturnType<typeof useGitActions> & {
  language: Language; staged: number; paths: string[]; conflicts: boolean; ahead: number; publish: boolean; folder: string; focus: boolean; focused: () => void;
}) {
  const t = copy[language];
  const total = paths.length;
  const review = useRef<HTMLDialogElement>(null);
  const [message, write] = useState(() => messages.get(folder) ?? "");
  function setMessage(text: string) {
    write(text);
    if (text) messages.set(folder, text); else messages.delete(folder);
  }
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!focus) return;
    field.current?.focus();
    focused();
  }, [focus]);
  const ready = total > 0 && !conflicts && !busy && !!message.trim();
  async function commit(confirmed = false) {
    if (!ready) return;
    if (!staged && !confirmed) return review.current?.showModal();
    review.current?.close();
    if (await act({ type: "commit", message: message.trim(), all: !staged, reviewed: staged ? undefined : paths })) setMessage("");
  }
  if (!note && !total && !ahead && !publish) return null;
  return <form className="commit-box" onSubmit={event => { event.preventDefault(); void commit(); }}>
    {note && <pre role={note.ok ? "status" : "alert"} data-ok={note.ok}>{note.text}</pre>}
    <dialog ref={review} aria-label={t.review}>
      <h2>{t.review}</h2><p>{t.reviewHint}</p>
      <pre dir="ltr">{paths.map(path => JSON.stringify(path)).join("\n")}</pre>
      <div className="form-buttons">
        <button type="button" onClick={() => review.current?.close()}>{t.cancel}</button>
        <button type="button" className="primary" onClick={() => void commit(true)}>{t.commitAll} · {total}</button>
      </div>
    </dialog>
    {conflicts && <small>{t.conflict}</small>}
    {total > 0 && <textarea ref={field} rows={2} maxLength={5000} value={message} placeholder={t.placeholder} aria-label={t.placeholder}
      onChange={event => setMessage(event.target.value)}
      onKeyDown={event => { if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void commit(); } }} />}
    <div>
      {total > 0 && <button className="primary" disabled={!ready}>{busy ? t.busy : `${staged ? t.commit : t.commitAll} · ${staged || total}`}</button>}
      {(ahead > 0 || publish) && <button type="button" className="secondary" disabled={busy} onClick={() => act({ type: "push" })}>
        <Icon name="up" />{publish ? t.publish : `${t.push} · ${ahead}`}</button>}
    </div>
  </form>;
}
