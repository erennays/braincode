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

export function CompareResults({ runs, render, stop, ...context }: Context & {
  runs: Child[]; render: (child: Child) => ReactNode; stop: (runs: Child[]) => void;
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
        {full && <Answer key={run.message} child={child} {...context} />}
      </article>;
    })}</div>;
  }
  return <div>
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
