import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Icon } from "./Icon";
import { ModelMenu } from "./ModelMenu";
import { agentCopy, agentNotice } from "./agentCopy";
import { isTrusted, knownModels, loadChoice, permits, providers, rememberModels, saveChoice, trust, type Choice } from "./agents";
import type { Language } from "./language";
import { ApprovalCard } from "./Steps";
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
  const menu = useRef<HTMLDivElement>(null);
  const [agent, setAgent] = useState<AgentStatus>();
  const [stored, choose] = useState(() => loadChoice(state.chat!));
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  // A message waiting for its session, first for folder trust and then for the connection.
  const [queued, setQueued] = useState<"trust" | "connect">();
  const generation = useRef(0);

  const ready = agent?.phase === "ready";
  const waiting = agent?.phase === "connecting" || agent?.phase === "running" ? agent.phase : null;
  const writing = state.messages.at(-1)?.status === "running";
  const live = agent && agent.phase !== "offline" ? agent : undefined;
  const choice: Choice = stored
    ?? { provider: live?.provider ?? providers.find(item => agent && !agent[item]) ?? "codex", access: live?.access ?? "ask", model: null };
  const modelsOf = (provider: Provider) =>
    live?.provider === provider && live.phase !== "connecting" ? live.models.choices : knownModels(provider);
  const session = live?.provider === choice.provider && permits(live, choice.access) ? live : undefined;
  const models = modelsOf(choice.provider) ?? [];
  const model = models.find(item => item.id === (choice.model ?? session?.models.current))
    ?? (choice.model ? undefined : models.find(item => item.id === "default"));
  const effort = model?.efforts?.length
    ? choice.effort && model.efforts.includes(choice.effort) ? choice.effort
      : (model.id === session?.models.current ? session.effort : null) ?? model.defaultEffort
    : undefined;
  const locked = busy || pending || !state.available;
  const canWrite = !locked && !waiting && !writing && !queued && !!draft.trim();

  async function request(action: AgentAction) {
    const sequence = ++generation.current;
    if (action.type !== "status") setPending(true);
    try {
      const next = await agentRequest(state, action);
      if (sequence !== generation.current) return;
      setAgent(next);
      setFailure(undefined);
      if (next.phase === "ready" || next.phase === "running") rememberModels(next.provider, next.models.choices);
      if (action.type === "prompt") edit("");
      if (action.type === "status" && queued === "connect") {
        if (next.phase === "ready") return await prompt(next);
        if (next.phase === "offline") setQueued(undefined);
      }
      if (action.type === "prompt" || next.phase === "running" || writing || agent?.phase === "running") {
        const data = await workspace({ type: "load" }, { project: state.project, chat: state.chat });
        if (sequence === generation.current) refresh(data);
      }
    } catch (cause) {
      if (sequence === generation.current) {
        // A decision can arrive after the agent withdrew its request.
        if (action.type === "decide") return await request({ type: "status" });
        setQueued(undefined);
        setFailure(cause instanceof Error ? cause.message : "failed");
      }
    } finally {
      if (sequence === generation.current) setPending(false);
    }
  }

  async function prompt(status: AgentStatus) {
    setQueued(undefined);
    const offered = status.models.choices.find(item => item.id === (choice.model ?? status.models.current));
    if (choice.model && !offered) {
      setFailure("modelUnavailable");
      return;
    }
    // ACP agents only report levels for their current model.
    const level = [choice.effort, effort].find(value => value && offered?.efforts?.includes(value));
    await request({ type: "prompt", body: draft, model: choice.model, effort: level, access: choice.access });
  }

  async function connect(provider: Provider, send: boolean) {
    trust(provider, folder);
    if (choice.provider !== provider) pick({ provider, access: choice.access, model: null });
    if (live) await request({ type: "disconnect" });
    setQueued(send ? "connect" : undefined);
    await request({ type: "connect", provider, access: choice.access });
  }

  function pick(next: Choice) {
    choose(next);
    setFailure(undefined);
    saveChoice(state.chat!, next);
  }

  function send() {
    if (!canWrite || !agent) return;
    if (session && ready) void prompt(session);
    else if (!agent[choice.provider] && isTrusted(choice.provider, folder)) void connect(choice.provider, true);
    else {
      setQueued("trust");
      menu.current?.showPopover();
    }
  }

  const check = useEffectEvent(() => { void request({ type: "status" }); });
  useEffect(() => {
    check();
    return () => { generation.current++; };
  }, []);
  useEffect(() => {
    if (pending || !(waiting || writing || queued === "connect") || failure) return;
    const timer = setTimeout(() => check(), 450);
    return () => clearTimeout(timer);
  }, [agent, state, pending, waiting, writing, queued, failure]);
  const dismissed = useEffectEvent((event: Event) => {
    if ((event as ToggleEvent).newState === "closed" && queued === "trust") setQueued(undefined);
  });
  useEffect(() => {
    const element = menu.current!;
    const listener = (event: Event) => dismissed(event);
    element.addEventListener("toggle", listener);
    return () => element.removeEventListener("toggle", listener);
  }, []);

  const notice = failure ?? agent?.error;
  const shownInHistory = notice && state.messages.at(-1)?.status === notice;
  return <form className="composer" onSubmit={event => { event.preventDefault(); send(); }}>
    {!!live?.approvals.length && <ApprovalCard approvals={live.approvals} busy={pending} language={language}
      decide={(id, allow) => { void request({ type: "decide", id, allow }); }} />}
    <textarea value={draft} maxLength={120000} placeholder={t.message} aria-label={t.message}
      readOnly={busy || pending || queued === "connect"} onChange={event => edit(event.target.value)}
      onKeyDown={event => {
        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
        if (!(event.ctrlKey || event.metaKey) && !matchMedia("(pointer: fine)").matches) return;
        event.preventDefault();
        send();
      }} />
    {notice && !shownInHistory && notice !== "unconfigured" && <div className="agent-notice" role="status">
      {agentNotice(language, notice)}
      {failure && <button type="button" onClick={() => request({ type: "status" })}>{t.refresh}</button>}
    </div>}
    <div className="composer-controls">
      <button type="button" className="square local-save" title={a.local} aria-label={a.local} disabled={!canWrite}
        onClick={async () => { if (await save()) edit(""); }}><Icon name="note" /></button>
      {waiting && <small role="status"><span className="dot online" />{live?.approvals.length ? a.approval : a[waiting]}</small>}
      <div className="submit-actions">
        <ModelMenu language={language} menu={menu} agent={agent} folder={folder} choice={choice} model={model} effort={effort}
          modelsOf={modelsOf} waiting={!!waiting} locked={locked} sending={queued === "trust"}
          fresh={!session && state.messages.length > 0} modifier={modifier} pick={pick}
          connect={provider => {
            const sending = queued === "trust" && provider === choice.provider;
            if (sending) menu.current?.hidePopover();
            void connect(provider, sending);
          }}
          disconnect={() => request({ type: "disconnect" })} />
        {waiting ? <button className="send stop" type="button" title={a.stop} aria-label={a.stop} disabled={pending}
          onClick={() => { setQueued(undefined); void request({ type: "cancel" }); }}><Icon name="stop" /></button>
          : <button className="send" title={a.send + " · Enter"} aria-label={a.send} disabled={!canWrite || !agent}><Icon name="up" /></button>}
      </div>
    </div>
  </form>;
}
