import { Icon } from "./Icon";
import { Action } from "./ActionMenu";
import { useEffect, useRef, useState } from "react";
import { agentCopy, agentNotice } from "./agentCopy";
import { knownModels, providerNames } from "./agents";
import type { Language } from "./language";
import { eligible, profileKey, type Profile } from "./Profiles";
import { standalone } from "./standalone";
import { post, type Snapshot } from "./workspaceApi";
import type { useDraft } from "./drafts";

type Options = { current: string | null; branches: string[]; dirty: boolean };
type Row = { profile: string; model: string; effort: string };
const initial = (profile: string): Row => ({ profile, model: "", effort: "" });

export function Compare({ state, language, profiles, store, disabled, refresh }: {
  state: Snapshot; language: Language; profiles: Profile[]; store: ReturnType<typeof useDraft>["store"];
  disabled: boolean; refresh: () => void;
}) {
  const { project, chat } = state;
  const dialog = useRef<HTMLDialogElement>(null);
  const [available, setAvailable] = useState(false);
  const [options, setOptions] = useState<Options>();
  const [base, setBase] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [access, setAccess] = useState<"read" | "ask">("read");
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState("");
  const tr = language === "tr";
  const a = agentCopy[language];
  const label = tr ? "Karşılaştır" : "Compare";
  const choices = profiles.filter(p => ["codex", "claude"].includes(p.provider) && eligible(p, project!));
  const profile = (row: Row) => choices.find(p => profileKey(p) === row.profile);
  const draft = store.read();
  useEffect(() => {
    if (project === standalone) return;
    const controller = new AbortController();
    post<boolean>("compare", { type: "eligible", project, chat }, controller.signal)
      .then(setAvailable).catch(() => { if (!controller.signal.aborted) setAvailable(false); });
    return () => controller.abort();
  }, [project, chat]);
  if (!available) return <Action><button type="button" disabled>{label} · {tr ? "Git worktree gerekli" : "Requires Git worktrees"}</button></Action>;
  async function open() {
    fail("");
    setOptions(undefined);
    setBase("");
    setAccess("read");
    const first = choices[0];
    const second = choices.find(p => p.provider !== first?.provider) ?? choices[1] ?? first;
    setRows(first ? [initial(profileKey(first)), initial(profileKey(second))] : []);
    dialog.current?.showModal();
    setBusy(true);
    try {
      const next = await post<Options>("compare", { type: "options", project, chat });
      setOptions(next);
      setBase(next.current && next.branches.includes(next.current) ? next.current : next.branches[0]);
    } catch { setBase(""); fail(a.failed); }
    finally { setBusy(false); }
  }
  function change(i: number, row: Row) {
    setRows(rows.map((old, j) => i === j ? row : old));
  }
  async function launch() {
    setBusy(true);
    fail("");
    try {
      await store.compare({ revision: state.revision, base, access, rows: rows.map(row => ({
        ...row, provider: profile(row)?.provider, model: row.model.trim(), effort: row.effort.trim() || undefined,
      })) });
      dialog.current?.close();
      refresh();
    } catch (e) {
      const key = e instanceof Error ? e.message : "failed";
      const messages: Record<string, string> = {
        running: tr ? "Yeterli boş oturum yok. Kullanmadığın bağlantıları kapat." : "Not enough session slots. Disconnect unused sessions.",
        worktree: tr ? "Git worktree oluşturulamadı. Tekrar denemeden önce branch’leri ve klasörleri kontrol et." :
          "Could not create worktrees. Check branches and folders before trying again.",
        invalid: tr ? "Mesajı, modeli ve effort seviyesini kontrol et." : "Check the prompt, model and effort.",
      };
      fail(messages[key] ?? agentNotice(language, key));
      refresh();
    }
    finally { setBusy(false); }
  }
  return <>
    <Action><button type="button" disabled={disabled || !profiles.length} onClick={open}><Icon name="split" />{label}</button></Action>
    <dialog className="compare" ref={dialog} aria-label={label} onCancel={e => { if (busy) e.preventDefault(); }}
      onKeyDown={e => { if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault(); e.stopPropagation(); }}>
      <h2>{label}</h2>
      <p className="compare-prompt">{draft.body || (tr ? "Önce bir mesaj yaz." : "Write a message first.")}</p>
      {!!draft.files.length && <p role="alert">{tr ? "Karşılaştırmak için ekleri kaldır." : "Remove attachments to compare."}</p>}
      <label>{tr ? "Başlangıç branch’i" : "Base branch"}
        <select value={base} onChange={e => setBase(e.target.value)}>
          {options?.branches.map(b => <option key={b}>{b}</option>)}
        </select>
      </label>
      {options?.dirty && <p role="alert">{tr ? "Commit edilmemiş değişikliklerin var. Ajanlar bunları görmeyecek." : "Agents won’t see your uncommitted changes."}</p>}
      <label>{a.access}<select value={access} onChange={e => setAccess(e.target.value === "ask" ? "ask" : "read")}>
        <option value="read">{a.levels.read}</option><option value="ask">{a.levels.ask}</option>
      </select></label>
      <small>{a.levelHelp[access]}</small>
      {rows.map((row, i) => {
        const models = knownModels(row.profile) ?? [];
        const efforts = models.find(m => m.id === row.model)?.efforts ?? [];
        return <fieldset key={i} disabled={busy}>
          <legend>#{i+1}</legend>
          <label>{tr ? "Ajan ve profil" : "Agent and profile"}
            <select value={row.profile} onChange={e => change(i, initial(e.target.value))}>
              {choices.map(p => <option key={p.id} value={profileKey(p)}>{providerNames[p.provider]} · {p.name}</option>)}
            </select>
          </label>
          <label>Model{models.length ? <select value={row.model} onChange={e => change(i, { ...row, model: e.target.value, effort: "" })}>
            <option value="" disabled>{tr ? "Model seç" : "Choose a model"}</option>
            {models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select> : <input value={row.model} maxLength={256} placeholder={tr ? "Model kimliği" : "Model ID"}
            onChange={e => change(i, { ...row, model: e.target.value })} />}</label>
          {!!efforts.length && <label>{a.effort}<select value={row.effort} onChange={e => change(i, { ...row, effort: e.target.value })}>
            <option value="">{tr ? "Varsayılan" : "Default"}</option>
            {efforts.map(e => <option key={e}>{e}</option>)}
          </select></label>}
        </fieldset>;
      })}
      {!rows.length ? <p>{a.profileUnavailable}</p> : <button type="button" disabled={busy}
        onClick={() => setRows(rows.length === 2 ? [...rows, initial(rows[0].profile)] : rows.slice(0, 2))}>
        {rows.length === 2 ? (tr ? "+ Üçüncü model" : "+ Third model") : (tr ? "Üçüncü modeli kaldır" : "Remove third model")}
      </button>}
      <p>{tr ? `${rows.length} ayrı çalışma başlar. Her biri kendi kotasını kullanır. Yalnızca güvendiğin repo’larda çalıştır.` :
        `${rows.length} runs, each using its own allowance. Only run in repositories you trust.`}</p>
      {error && <p role="alert">{error}</p>}
      <footer className="row">
        <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>{tr ? "Vazgeç" : "Cancel"}</button>
        <button type="button" className="primary" onClick={launch}
          disabled={busy || disabled || !base || !draft.body.trim() || !!draft.files.length || draft.state !== "saved" ||
            !rows.length || rows.some(r => !profile(r) || !r.model.trim())}>
          {tr ? `${rows.length} çalışmayı başlat` : `Start ${rows.length} runs`}
        </button>
      </footer>
    </dialog>
  </>;
}
