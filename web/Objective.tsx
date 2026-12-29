import { Icon } from "./Icon";
import { Action } from "./ActionMenu";
import { useRef, useState } from "react";
import type { Language } from "./language";
import { workspace, type Snapshot } from "./workspaceApi";

const copy = {
  en: { title: "Objective", pause: "Pause", paused: "Paused", resume: "Resume", clear: "Clear", cancel: "Cancel", save: "Save",
    hint: "Included with messages you send while active. Queued messages keep their original objective.",
    failed: "Could not save. Refresh and try again." },
  tr: { title: "Hedef", pause: "Duraklat", paused: "Duraklatıldı", resume: "Sürdür", clear: "Temizle", cancel: "Vazgeç", save: "Kaydet",
    hint: "Etkin olduğunda gönderdiğin mesajlara eklenir. Sıradaki mesajlar ilk hedeflerini korur.",
    failed: "Kaydedilemedi. Yenileyip tekrar dene." },
};

export function ObjectiveBlock({ text, language }: { text: string; language: Language }) {
  return <div className="objective-block"><strong>{copy[language].title}</strong>{"\n"}{text}</div>;
}

export function Objective({ state, language, disabled, refresh }: {
  state: Snapshot; language: Language; disabled: boolean; refresh: (data: Snapshot) => void;
}) {
  const t = copy[language];
  const current = state.objective;
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const locked = disabled || pending;
  const count = Array.from(draft).length;
  async function change(text: string | null, paused: boolean) {
    setPending(true);
    setError(false);
    try {
      refresh(await workspace({ type: "objective", text, paused }, { project: state.project, chat: state.chat }, state.revision));
      dialog.current?.close();
    } catch { setError(true); }
    finally { setPending(false); }
  }
  return <div className="planning objective">
    <Action><button type="button" disabled={locked} title={current?.text}
      onClick={() => { setError(false); setDraft(current?.text ?? ""); dialog.current?.showModal(); }}>
      <Icon name="pin" />{t.title}{current?.paused && " · " + t.paused}
    </button>
    {current && <>
      <button type="button" disabled={locked} onClick={() => change(current.text, !current.paused)}>{current.paused ? t.resume : t.pause}</button>
      <button type="button" disabled={locked} onClick={() => change(null, false)}>{t.clear}</button>
    </>}</Action>
    {error && !dialog.current?.open && <small role="alert">{t.failed}</small>}
    <dialog ref={dialog} aria-label={t.title}>
      <h2>{t.title}</h2>
      <p>{t.hint}</p>
      <textarea aria-label={t.title} value={draft} onChange={e => setDraft(e.target.value)} />
      {error && <small role="alert">{t.failed}</small>}
      <footer className="row"><small>{count} / 2000</small>
        <button type="button" onClick={() => dialog.current?.close()}>{t.cancel}</button>
        <button type="button" className="primary" disabled={locked || !draft.trim() || count > 2000}
          onClick={() => change(draft, current?.paused ?? false)}>{t.save}</button>
      </footer>
    </dialog>
  </div>;
}
