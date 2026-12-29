import { useEffect, useRef, useState, type ReactNode } from "react";
import { appendDraft } from "./drafts";
import type { Language } from "./language";
import { Markdown } from "./Reply";
import { post, type AgentStatus, type Snapshot } from "./workspaceApi";

export type Child = NonNullable<AgentStatus["children"]>[number];
export const activeRun = (child: Child) => ["running", "connecting"].includes(child.phase);

type Context = { state: Snapshot; language: Language; disabled: boolean };

function Answer({ state, child, language, disabled }: Context & { child: Child }) {
  const tr = language === "tr";
  const { project, chat } = state;
  const { message, model, ask, cleaned } = child.comparison!;
  const [result, setResult] = useState<{ body: string; changed: number | null }>();
  const [failed, fail] = useState(false);
  const [notice, report] = useState("");
  useEffect(() => {
    if (!message) return;
    const controller = new AbortController();
    post<{ body: string; changed: number | null }>("compare", { type: "result", project, chat, child: child.id, message }, controller.signal)
      .then(setResult).catch(() => { if (!controller.signal.aborted) fail(true); });
    return () => controller.abort();
  }, [project, chat, child.id, message]);
  if (!message) return null;
  if (failed) return <p role="alert">{tr ? "Yanıt yüklenemedi." : "Could not load the reply."}</p>;
  if (!result) return <p>…</p>;
  return <>
    {ask && !cleaned && <p>{tr ? "Değişen dosya" : "Changed files"} · {result.changed ?? "?"}</p>}
    {result.body && <>
      <button type="button" className="secondary" disabled={disabled} onClick={() => {
        const ok = appendDraft(chat!, model + "\n" + result.body);
        report(ok ? (tr ? "Taslağa eklendi." : "Added to draft.") :
          (tr ? "Taslak hazır değil veya yanıt 120.000 karakter sınırını aşıyor." : "Draft unavailable or reply exceeds the 120,000-character limit."));
      }}>{tr ? "Taslağa ekle" : "Add to draft"}</button>
      {notice && <p role="status">{notice}</p>}
      <Markdown body={result.body} language={language} />
    </>}
  </>;
}

function Cleanup({ child, state, language, disabled, refresh }: Context & { child: Child; refresh: () => void }) {
  const tr = language === "tr";
  const [confirm, ask] = useState(false);
  const [busy, lock] = useState(false);
  const [notice, report] = useState("");
  const run = child.comparison!;
  async function remove() {
    lock(true);
    try {
      const result = await post<{ branchRemoved: boolean }>("compare", { project: state.project, chat: state.chat,
        type: "clean", child: child.id, comparison: run.id, confirm: true }, undefined, 60000);
      report(result.branchRemoved ? "" : (tr ? "Worktree kaldırıldı. Git branch’i korudu." : "Worktree removed. Git kept the branch."));
      refresh();
    } catch (e) {
      const errors: Record<string, string> = {
        terminalOpen: tr ? "Önce bu klasörün terminalini kapat." : "Close this folder’s terminal first.",
        running: tr ? "Ajan hâlâ çalışıyor." : "The agent is still running.",
        dirtyWorktree: tr ? "Değişiklikler veya izlenmeyen dosyalar var. Yok sayılan dosyaları da kontrol et." :
          "Check modified, untracked and ignored files before removing this worktree.",
        changedBranch: tr ? "Branch değişmiş veya yeni commit var." : "The branch changed or has new commits.",
      };
      report(errors[e instanceof Error ? e.message : ""] ?? (tr ? "Worktree kaydını ve başka sohbetlerde kullanılıp kullanılmadığını kontrol et." :
        "Check the Git registration and whether another conversation uses this worktree."));
    } finally { lock(false); ask(false); }
  }
  if (run.cleaned) return <p>{notice || (tr ? "Worktree kaldırıldı." : "Worktree removed.")}</p>;
  return <div className="compare-clean">
    {confirm ? <>
      <p>{tr ? "Bu worktree ve branch kaldırılsın mı? Sohbet geçmişi kalır." :
        "Remove this worktree and its branch? Conversation history stays."}</p>
      <bdi dir="ltr">{child.folder}</bdi>
      <div>
        <button type="button" disabled={busy} onClick={() => ask(false)}>{tr ? "Vazgeç" : "Cancel"}</button>
        <button type="button" className="danger" disabled={busy || disabled} onClick={remove}>{tr ? "Kaldır" : "Remove"}</button>
      </div>
    </> : <button type="button" className="secondary" disabled={disabled || activeRun(child)} onClick={() => { report(""); ask(true); }}>
      {tr ? "Temizle" : "Clean up"}
    </button>}
    {notice && <p role="alert">{notice}</p>}
  </div>;
}

export function CompareResults({ runs, render, stop, refresh, ...context }: Context & {
  refresh: () => void; runs: Child[]; render: (child: Child) => ReactNode; stop: (runs: Child[]) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, show] = useState(false);
  const tr = context.language === "tr";
  const title = runs[0].comparison!.title;
  const active = runs.filter(activeRun);
  const stopAll = !!active.length && <button type="button" disabled={context.disabled} onClick={() => stop(active)}>
    {tr ? "Tümünü durdur" : "Stop all"}
  </button>;
  function cards(full: boolean) {
    return <div className="compare-grid">{runs.map(child => {
      const run = child.comparison!;
      return <article key={child.id}>
        {render(child)}
        <small>{run.model}{run.effort && " · " + run.effort} · {run.elapsed} {tr ? "sn" : "s"}
          {run.tokens != null && " · " + run.tokens.toLocaleString(context.language) + (tr ? " token" : " tokens")}</small>
        {full && <Cleanup child={child} refresh={refresh} {...context} />}
        {full && <Answer key={run.message} child={child} {...context} />}
      </article>;
    })}</div>;
  }
  return <div className="compare-group">
    <strong>{title}</strong>
    <button type="button" className="secondary" onClick={() => { show(true); dialog.current?.showModal(); }}>
      {tr ? "Sonuçları karşılaştır" : "Compare results"}
    </button>
    {stopAll}
    {!open && cards(false)}
    <dialog className="compare-results" aria-label={title} ref={dialog} onClose={() => show(false)}>
      <header><strong>{title}</strong>{stopAll}
        <button type="button" className="secondary" onClick={() => dialog.current?.close()}>{tr ? "Kapat" : "Close"}</button>
      </header>
      {open && cards(true)}
    </dialog>
  </div>;
}
