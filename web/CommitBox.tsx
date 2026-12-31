import { useEffect, useRef, useState } from "react";
import { brief, briefFailure } from "./brief";
import { Icon } from "./Icon";
import type { Language } from "./language";
import type { useGitActions } from "./gitActions";

const copy = {
  en: {
    review: "Commit all changes?", cancel: "Cancel", reviewHint: "No files were staged. This includes untracked files and files hidden by the filter.",
    placeholder: "What changed?", commit: "Commit staged", commitAll: "Commit everything", push: "Push", publish: "Publish branch", suggest: "Suggest a message", writing: "Writing…", hint: "The agent of this conversation reads the changes and writes a message. Uses a little allowance.",
    busy: "Working…", conflict: "Resolve conflicts and stage those files first.",
  },
  tr: {
    review: "Tüm değişiklikler commit’lensin mi?", cancel: "Vazgeç", reviewHint: "Dosya seçmedin. Takip edilmeyen dosyalar ve filtreyle gizlenenler de dahil edilecek.",
    placeholder: "Ne değişti?", commit: "Staged dosyaları commit’le", commitAll: "Hepsini commit’le", push: "Gönder", publish: "Branch’i yayınla", suggest: "Mesaj öner", writing: "Yazıyor…", hint: "Bu sohbetin ajanı değişiklikleri okuyup mesaj yazar. Kotandan az harcar.",
    busy: "Çalışıyor…", conflict: "Önce conflict’leri çöz ve o dosyaları stage et.",
  },
};

/** A message being written survives closing the tab or changing the conversation. */
const messages = new Map<string, string>();

export function CommitBox({ language, staged, paths, conflicts, ahead, publish, act, busy, note, project, chat, folder, intent, focused }: ReturnType<typeof useGitActions> & {
  language: Language; staged: number; paths: string[]; conflicts: boolean; ahead: number; publish: boolean; project: number; chat?: number; folder: string; intent?: "commit" | "both"; focused: () => void;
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
  const [push, setPush] = useState(false);
  useEffect(() => {
    if (!intent) return;
    setPush(intent === "both");
    field.current?.focus();
    focused();
  }, [intent]);
  const ready = total > 0 && !conflicts && !busy && !!message.trim();
  const [writing, setWriting] = useState(false);
  const [problem, fail] = useState<string>();
  async function suggest() {
    if (!chat) return;
    setWriting(true);
    fail(undefined);
    try {
      const text = await brief("commit", project, chat, folder);
      // Text typed in the meantime wins.
      if (messages.get(folder)) return;
      messages.set(folder, text);
      write(text);
    } catch (cause) { fail(briefFailure(cause, language)); }
    finally { setWriting(false); }
  }
  async function commit(confirmed = false) {
    if (!ready) return;
    if (!staged && !confirmed) return review.current?.showModal();
    review.current?.close();
    if (await act({ type: "commit", message: message.trim(), all: !staged, reviewed: staged ? undefined : paths })) {
      setMessage("");
      if (push) {
        setPush(false);
        await act({ type: "push" });
      }
    }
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
    {push && <label><input type="checkbox" checked onChange={() => setPush(false)} />{language === "tr" ? "Commit sonrası push yap" : "Push after commit"}</label>}
    {problem && <small role="alert">{problem}</small>}
    <div>
      {total > 0 && !conflicts && chat && !message && <button type="button" className="secondary suggest" title={t.hint} disabled={writing} onClick={() => void suggest()}>
        <Icon name="robot" />{writing ? t.writing : t.suggest}</button>}
      {total > 0 && <button className="primary" disabled={!ready}>{busy ? t.busy : `${staged ? t.commit : t.commitAll}${push ? " + Push" : ""} · ${staged || total}`}</button>}
      {(ahead > 0 || publish) && <button type="button" className="secondary" disabled={busy} onClick={() => act({ type: "push" })}>
        <Icon name="up" />{publish ? t.publish : `${t.push} · ${ahead}`}</button>}
    </div>
  </form>;
}
