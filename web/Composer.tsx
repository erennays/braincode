import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Icon } from "./Icon";
import { agentCopy, agentNotice } from "./agentCopy";
import type { Language } from "./language";
import { agentRequest, workspace, type AgentAction, type AgentStatus, type Provider, type Snapshot } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";

type Props = {
  state: Snapshot;
  folder: string;
  language: Language;
  draft: string;
  busy: boolean;
  modifier: string;
  edit: (value: string) => void;
  save: () => Promise<boolean>;
  refresh: (state: Snapshot) => void;
};

export function Composer({ state, folder, language, draft, busy, modifier, edit, save, refresh }: Props) {
  const t = workspaceCopy[language];
  const a = agentCopy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [agent, setAgent] = useState<AgentStatus>();
  const [provider, setProvider] = useState<Provider>();
  const [effort, setEffort] = useState<string>();
  const [model, setModel] = useState<string>();
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const generation = useRef(0);
  const ready = agent?.phase === "ready";
  const waiting = agent?.phase === "connecting" || agent?.phase === "running" ? agent.phase : null;
  const writing = state.messages.at(-1)?.status === "running";
  const locked = busy || pending || !state.available;
  const canSend = !locked && !waiting && !writing && !!draft.trim();
  const choices = agent?.models.choices ?? [];
  const selected = model ?? agent?.models.current ?? "";
  const choice = choices.find(m => m.id === selected);
  const selectedKnown = !!choice;
  const reasoning = effort ?? (selected === agent?.models.current ? agent?.effort : null) ?? choice?.defaultEffort;
  const active = ready || !!waiting;
  const providers = ["codex", "claude", "antigravity", "copilot", "acp"] as const;
  const preferred = agent && !agent.acp ? "acp" : providers.find(p => agent && !agent[p]) ?? "codex";
  const source = agent && active ? agent.provider : provider ?? (agent?.error ? agent.provider : preferred);
  const setup = agent?.[source];
  const reader = source !== "acp" && source !== "antigravity";
  const providerName = source === "acp" ? "ACP" : source;

  async function request(action: AgentAction) {
    const sequence = ++generation.current;
    if (action.type !== "status") setPending(true);
    try {
      const next = await agentRequest(state, action);
      if (sequence !== generation.current) return;
      setAgent(next);
      setFailure(undefined);
      if (action.type === "prompt") edit("");
      if (next.phase === "offline") {
        setModel(undefined);
        setEffort(undefined);
      }
      if (action.type === "prompt" || next.phase === "running" || writing || agent?.phase === "running") {
        const data = await workspace({ type: "load" }, { project: state.project, chat: state.chat });
        if (sequence === generation.current) refresh(data);
      }
    } catch (cause) {
      if (sequence === generation.current) setFailure(cause instanceof Error ? cause.message : "failed");
    } finally {
      if (sequence === generation.current) setPending(false);
    }
  }

  const check = useEffectEvent(() => { void request({ type: "status" }); });
  useEffect(() => {
    check();
    return () => { generation.current++; };
  }, []);
  useEffect(() => {
    if (pending || !(waiting || writing) || failure) return;
    const timer = setTimeout(() => check(), 450);
    return () => clearTimeout(timer);
  }, [agent, state, pending, waiting, writing, failure]);

  const notice = failure ?? agent?.error;
  const shownInHistory = notice && state.messages.at(-1)?.status === notice;
  return <>
    <form className="composer" onSubmit={async e => {
      e.preventDefault();
      if (canSend && await save()) edit("");
    }}>
      <textarea value={draft} maxLength={120000} placeholder={t.message} aria-label={t.message}
        readOnly={busy || pending} onChange={e => edit(e.target.value)}
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }} />
      {notice && !shownInHistory && notice !== "unconfigured" && <div className="agent-notice" role="status">
        {agentNotice(language, notice)}
        {failure && <button type="button" onClick={() => request({ type: "status" })}>{t.refresh}</button>}
      </div>}
      <div className="composer-controls">
        <button type="button" className="agent-link" onClick={() => dialog.current?.showModal()}>
          <span className={ready || waiting ? "dot online" : "dot"} />
          {waiting ? a[waiting] : ready ? providerName : a.connect}
          <Icon name="down" />
        </button>
        {ready && !!choices.length && <select className="model" aria-label={a.model} value={selected}
          disabled={pending} onChange={e => { setModel(e.target.value); setEffort(undefined); }}>
          {!selectedKnown && <option value={selected}>{selected || a.model}</option>}
          {choices.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>}
        {ready && !!choice?.efforts?.length && <select className="model effort" aria-label={a.effort} title={a.effort}
          value={reasoning ?? ""} disabled={pending} onChange={e => setEffort(e.target.value || undefined)}>
          {!choice.defaultEffort && <option value="">{a.automatic}</option>}
          {choice.efforts.map(value => <option key={value}>{value}</option>)}
        </select>}
        <div className="submit-actions">
          {waiting ? <button className="secondary stop" type="button" disabled={pending}
            onClick={() => request({ type: "cancel" })}>{a.stop}</button> : <>
            <button className={ready ? "local-save" : "primary"} title={a.local + " · " + modifier + " + Enter"} disabled={!canSend}>
              {t.save}{!ready && <kbd aria-hidden="true">{modifier}<Icon name="enter" /></kbd>}
            </button>
            {ready && <button className="primary send" type="button" disabled={!canSend || !!failure || (!!model && !selectedKnown)}
              onClick={() => request({ type: "prompt", body: draft, model: selectedKnown ? selected : null, effort: reasoning })}>
              {a.send}
            </button>}
          </>}
        </div>
      </div>
    </form>
    <dialog ref={dialog} aria-labelledby={"agent-title-" + state.chat} className="agent-panel">
      <div className="row"><h2 id={"agent-title-" + state.chat}>{a.title}</h2>
        <button className="square" aria-label={t.close} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
      </div>
      {!active && <div className="agent-options" role="group" aria-label={a.provider}>
        {providers.map(value => <button key={value} aria-pressed={source === value}
          onClick={() => setProvider(value)}>{value === "acp" ? "ACP" : value}</button>)}
      </div>}
      {active && <p>{providerName} · {waiting ? a[waiting] : a.ready}</p>}
      {setup ? <p role="status">{agentNotice(language, setup)}
        {source !== "acp" && <code> BRAINCODE_{source.toUpperCase()}</code>}</p> : agent && <>
        {notice && agent.provider === source && <p role="status">{agentNotice(language, notice)}</p>}
        <code>{folder}</code>
        {!active && <p>{reader ? a.readerTrust : a.trust}</p>}
        <p>{reader ? a.readerLimits : a.limits}</p>
        {source === "antigravity" && <p>{a.cliRules}</p>}<p>{a.privacy}</p>
        <div className="form-buttons">
          <button onClick={() => dialog.current?.close()}>{a.cancel}</button>
          <button className="primary" disabled={pending || (!active && !state.available)} onClick={() => {
            dialog.current?.close();
            void request(active ? { type: "disconnect" } : { type: "connect", provider: source });
          }}>{active ? a.disconnect : a.start}</button>
        </div>
      </>}
    </dialog>
  </>;
}
