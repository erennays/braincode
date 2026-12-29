import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import type { Run } from "./Dialogs";
import { post } from "./workspaceApi";
import type { workspaceCopy } from "./workspaceCopy";

type Text = typeof workspaceCopy.en;
type Input = { address: string; folder: string; name: string };
type Status = { id: string; percent?: number; result?: { project?: number; error?: string } };
let job: (Status & Input) | undefined;
let percent: number | undefined;
const events = new EventTarget();
function subscribe(fn: () => void) {
  events.addEventListener("change", fn);
  return () => events.removeEventListener("change", fn);
}
function update(next?: typeof job) {
  job = next;
  move(undefined);
}
function move(next?: number) {
  percent = next;
  events.dispatchEvent(new Event("change"));
}
export async function start(input: Input) {
  const { id } = await post<Status>("clone", { type: "start", ...input });
  update({ ...input, id });
}
export function useDownload() {
  return useSyncExternalStore(subscribe, () => job);
}
export function Download({ text, run, inline = false }: { text: Text; run: Run; inline?: boolean }) {
  const current = useDownload();
  const [busy, setBusy] = useState(false);
  const done = useSyncExternalStore(subscribe, () => percent);
  const open = useEffectEvent((project: number) => run({ type: "load" }, { project, chat: null }));
  useEffect(() => {
    if (inline || !current || current.result) return;
    let timer: number;
    async function check() {
      try {
        const status = await post<Status>("clone", { type: "status" });
        const { id, result } = status;
        if (!job || job !== current) return;
        move(status.percent ?? undefined);
        if (id !== current.id) return update({ ...current, result: { error: "git" } });
        if (result?.project && await open(result.project)) return update();
        if (result?.error) return update(result.error === "cancelled" ? undefined : { ...current, result });
      } catch { /* Retry a lost response while this job is active. */ }
      if (job === current) timer = window.setTimeout(check, document.hidden ? 5000 : 800);
    }
    void check();
    return () => clearTimeout(timer);
  }, [current, inline]);
  if (!current) return null;
  const error = current.result?.error;
  async function act() {
    if (!current) return;
    setBusy(true);
    try {
      if (error) await start({ address: current.address, folder: current.folder, name: current.name });
      else await post("clone", { type: "cancel", id: current.id });
    } catch (e) { if (error) update({ ...current, result: { error: (e as Error).message } }); }
    finally { setBusy(false); }
  }
  return <div className={inline ? "download" : "download floating"} role="status">
    <span>{current.name} · {error ? explain(text, error) : text.downloading + (done === undefined ? "" : " " + text.percent(done))}</span>
    {!error && <progress max={100} value={done} />}
    <button type="button" disabled={busy} onClick={act}>{error ? text.retryClone : text.cancel}</button>
    {error && <button type="button" onClick={() => update()}>{text.close}</button>}
  </div>;
}
export function explain(text: Text, error: string) {
  return Object.hasOwn(text.cloneErrors, error) ? text.cloneErrors[error as keyof Text["cloneErrors"]] : text.cloneErrors.git;
}
