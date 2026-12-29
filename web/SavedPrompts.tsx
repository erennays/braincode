import { Action } from "./ActionMenu";
import { useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";
import type { useDraft } from "./drafts";
import { post, type Attachment, type Snapshot } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";

const copy = {
  en: { title: "Saved drafts", save: "Save for later", empty: "Clear or save the current draft before restoring another.",
    expires: "Attachments expire after 24 hours.", expired: "Expired attachments. Restore the text and attach these files again?",
    error: "Could not update drafts. Refresh and check the current draft.", failed: "Could not recall the request." },
  tr: { title: "Kayıtlı taslaklar", save: "Sonrası için sakla", empty: "Geri yüklemeden önce mevcut taslağı temizle veya sakla.",
    expires: "Eklerin süresi 24 saat sonra dolar.", expired: "Eklerin süresi doldu. Metni geri yükleyip bu dosyaları yeniden eklemek ister misin?",
    error: "Taslaklar güncellenemedi. Yenileyip mevcut taslağı kontrol et.", failed: "İstek geri getirilemedi." },
};

type Saved = { id: string; preview: string; names: string[]; expired: boolean };
type Store = ReturnType<typeof useDraft>["store"];

export function SavedPrompts({ language, store, disabled }: { language: Language; store: Store; disabled: boolean }) {
  const t = copy[language], w = workspaceCopy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, show] = useState<Saved[]>();
  const [busy, lock] = useState(false);
  const [error, report] = useState(false);
  const draft = store.read();
  const empty = !draft.body && !draft.files.length;
  async function open() {
    dialog.current?.showModal();
    report(false);
    show(undefined);
    try { show(await post<Saved[]>("shelf", { type: "list" })); }
    catch { report(true); }
  }
  async function move(row?: Saved) {
    if (row?.expired && !confirm([t.expired, ...row.names].join("\n"))) return;
    lock(true);
    try {
      await store.transfer(row);
      dialog.current?.close();
    } catch { report(true); }
    finally { lock(false); }
  }
  return <>
    <Action><button type="button" className="shelf" title={t.title} aria-label={t.title} disabled={disabled} onClick={open}><Icon name="clock" />{t.title}</button></Action>
    <dialog ref={dialog} className="saved-prompts" aria-label={t.title} onCancel={e => { if (busy) e.preventDefault(); }}>
      <div className="row"><h2>{t.title} · {rows?.length ?? "…"}/100</h2>
        <button type="button" className="square" aria-label={w.close} disabled={busy} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
      </div>
      {error && <p role="alert">{t.error}</p>}
      <button type="button" className="primary" disabled={busy || disabled || empty || !rows || rows.length >= 100}
        onClick={() => move()}>{t.save}</button>
      <p>{!empty && rows?.length ? t.empty : t.expires}</p>
      {rows?.map(row => <div key={row.id} className="row">
        <div><span>{row.preview}</span><small>{row.names.join(", ")}</small></div>
        <button type="button" disabled={!empty || disabled || busy} onClick={() => move(row)}>{w.restore}</button>
      </div>)}
    </dialog>
  </>;
}

export function useRecall(messages: Snapshot["messages"], store: Store, language: Language) {
  const position = useRef<{ id: number; body: string; files: ReturnType<Store["read"]>["files"] } | undefined>(undefined);
  const seq = useRef(0);
  const [failed, report] = useState(false);
  function recall(event: KeyboardEvent<HTMLTextAreaElement>) {
    const older = event.key === "ArrowUp";
    if ((!older && event.key !== "ArrowDown") || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey || event.nativeEvent.isComposing) return;
    const { body, files } = store.read();
    const last = position.current;
    const browsing = last && last.body === body && last.files === files;
    if (!browsing && (body || files.length || !older)) return;
    const sent = messages.filter((m, i) => !m.status && messages[i + 1]?.status);
    const index = browsing ? sent.findIndex(m => m.id === last.id) : sent.length;
    if (index < 0 || (older && !index)) return;
    event.preventDefault();
    const next = sent[index + (older ? -1 : 1)];
    const current = ++seq.current;
    report(false);
    void Promise.all((next?.attachments ?? []).map(async (a, i) => ({
      ...await post<Attachment>("attachment", { chat: store.target.chat, id: a.id }), key: -1 - i,
    }))).then(restored => {
      const draft = store.read();
      if (current !== seq.current || draft.body !== body || draft.files !== files) return;
      position.current = next && { id: next.id, body: next.body, files: restored };
      store.edit({ body: next?.body ?? "", files: restored });
    }).catch(() => { if (current === seq.current) report(true); });
  }
  return { recall, error: failed && copy[language].failed };
}
