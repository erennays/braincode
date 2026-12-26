import { useRef, useState } from "react";
import { reveal } from "./Steps";
import type { Language } from "./language";
import { post, type Chat } from "./workspaceApi";

const copy = {
  en: {
    title: "Review file changes", partial: "Only some files could be captured.", unavailable: "File snapshot unavailable.",
    before: "Before", after: "After", missing: "File absent", empty: "Empty file", close: "Close",
    note: "Includes any edits made during this turn. Restoring affects the working file only. Staged changes, commits and external actions remain.",
    conflict: "The file or repository changed. Nothing was overwritten.", failed: "Cannot complete this operation. Check the folder and wait for running agents to finish.",
    created: "New file · preview only", restored: "Restored", restore: "Restore this file", confirm: "Confirm restore", cancel: "Cancel",
    confirmText: "Write the earlier contents to this path?", loading: "Loading…",
  },
  tr: {
    title: "Dosya değişikliklerini incele", partial: "Bazı dosyalar kayda alınamadı.", unavailable: "Dosya kaydı alınamadı.",
    before: "Önce", after: "Sonra", missing: "Dosya yok", empty: "Boş dosya", close: "Kapat",
    note: "Bu işlem sırasında yapılan tüm düzenlemeleri içerir. Yalnızca çalışma dosyası geri yüklenir. Git’e hazırlanmış değişiklikler, commit’ler ve harici işlemler korunur.",
    conflict: "Dosya veya depo değişmiş. Üzerine yazılmadı.", failed: "İşlem tamamlanamadı. Klasörü kontrol et ve çalışan ajanların bitmesini bekle.",
    created: "Yeni dosya · yalnızca önizleme", restored: "Geri yüklendi", restore: "Bu dosyayı geri yükle", confirm: "Geri yüklemeyi onayla", cancel: "Vazgeç",
    confirmText: "Bu dosyanın önceki içeriği geri yüklensin mi?", loading: "Yükleniyor…",
  },
};

type Entry = { path: string; restored: boolean };
type Preview = { before: string | null; after: string | null; safe: boolean; restored: boolean };

function comparison(before: string | null, after: string | null) {
  const a = before?.split("\n") ?? [], b = after?.split("\n") ?? [];
  let start = 0, end = 0;
  while (start < a.length && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  const lines = (text: string[], mark: string) =>
    reveal(text.slice(start, text.length - end).map(line => mark + " " + line).join("\n"));
  return { line: start + 1, removed: lines(a, "-"), added: lines(b, "+") };
}

export function Checkpoint({ chat, message, language, state }: {
  chat: Chat; message: number; language: Language; state: string;
}) {
  const t = copy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [selected, select] = useState("");
  const [view, show] = useState<Preview>();
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  const [confirm, ask] = useState(false);
  const source = { project: chat.project, chat: chat.id, message };
  const diff = view && comparison(view.before, view.after);

  async function review(path?: string) {
    wait(true);
    fail("");
    ask(false);
    show(undefined);
    try {
      if (path === undefined) {
        setEntries([]);
        const files = await post<Entry[]>("checkpoint", source);
        setEntries(files);
        path = files[0].path;
      }
      select(path);
      show(await post<Preview>("checkpoint", { ...source, path }));
    } catch { fail(t.failed); }
    finally { wait(false); }
  }

  async function restore() {
    if (!confirm || !view?.safe || !selected || busy) return;
    wait(true);
    try {
      await post("checkpoint", { ...source, path: selected, restore: true });
      setEntries(entries.map(e => e.path === selected ? { ...e, restored: true } : e));
      show({ ...view, restored: true });
    } catch (e) {
      fail(e instanceof Error && e.message === "stale" ? t.conflict : t.failed);
    } finally { ask(false); wait(false); }
  }

  if (state === "clean") return null;
  if (state !== "ready" && state !== "partial") return <small>{state === "limited" ? t.partial : t.unavailable}</small>;
  return <>
    <button className="review-turn" type="button" onClick={() => {
      dialog.current?.showModal();
      void review();
    }}>{t.title}</button>
    <dialog ref={dialog} className="checkpoint" aria-label={t.title} onCancel={e => { if (busy) e.preventDefault(); }}>
      <h2>{t.title}</h2>
      <p>{t.note} {state === "partial" && t.partial}</p>
      {entries.length > 0 && <select aria-label={t.title} value={selected} disabled={busy || confirm}
        onChange={e => void review(e.target.value)}>
        {entries.map(e => <option key={e.path} value={e.path}>{e.restored ? "✓ " : ""}{reveal(e.path)}</option>)}
      </select>}
      {view && diff && <>
        <pre className="step-detail" dir="ltr" tabIndex={0}>
          <div data-kind="@">@@ {diff.line} · − {t.before} / + {t.after} @@</div>
          {diff.removed && <div data-kind="-">{diff.removed}</div>}
          {diff.added && <div data-kind="+">{diff.added}</div>}
        </pre>
        <details><summary>{t.before} / {t.after}</summary>
          {[view.before, view.after].map((text, i) => <pre className="step-detail" key={i} dir="ltr">
            {text === null ? t.missing : reveal(text) || t.empty}
          </pre>)}
        </details>
        <p role="status">{view.restored ? t.restored : view.before === null ? t.created : !view.safe ? t.conflict : ""}</p>
      </>}
      {error && <p className="problem" role="alert">{error}</p>}
      {busy && <p role="status">{t.loading}</p>}
      {confirm && <p>{t.confirmText} <b dir="ltr">{reveal(selected)}</b></p>}
      <div className="form-buttons">
        <button type="button" disabled={busy} onClick={() => confirm ? ask(false) : dialog.current?.close()}>{confirm ? t.cancel : t.close}</button>
        {view?.safe && !view.restored && view.before !== null && !error && <button type="button" className="primary"
          disabled={busy} onClick={() => confirm ? void restore() : ask(true)}>{confirm ? t.confirm : t.restore}</button>}
      </div>
    </dialog>
  </>;
}
