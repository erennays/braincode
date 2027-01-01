import { createPortal } from "react-dom";
import { Action, ActionMenu, ActionSlots, PanelBridge } from "./ActionMenu";
import { Compare } from "./Compare";
import { Objective } from "./Objective";
import { eligible, profileKey } from "./Profiles";
import { AgentCard, Subagents } from "./Subagents";
import { useSlash } from "./Slash";
import { Questions, clearAnswers } from "./Questions";
import { Planning } from "./Planning";
import { QuotaNotice } from "./QuotaNotice";
import { quota } from "./quota";
import { ContextUse, Handoff, type Transfer } from "./Handoff";
import { useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import { Icon } from "./Icon";
import { ModelMenu } from "./ModelMenu";
import { Billing, TrustFolder } from "./TrustFolder";
import { HeldFiles } from "./Attachments";
import { SavedPrompts, useRecall } from "./SavedPrompts";
import { useDraft } from "./drafts";
import { Followups, queueCopy, steerable } from "./Followups";
import { maxFiles, prepare, type Held } from "./fileData";
import { agentCopy, agentNotice } from "./agentCopy";
import {
  isTrusted, knownModels, loadChoice, permits, planSupported, providerCapabilities, providers,
  readOnlyUnverified, rememberModels, resolveChoice, resumeRoute, saveChoice, subagentSupported, trust, type Choice,
} from "./agents";
import type { Language } from "./language";
import { useMention } from "./Mention";
import { ApprovalCard } from "./Steps";
import { agentRequest, workspace, type AgentAction, type AgentStatus, type Provider, type Snapshot } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";

type Props = {
  accounts: () => void;
  firstSend: boolean;
  consumed: () => void;
  actions?: HTMLElement | null;
  visit: (chat: number) => void;
  state: Snapshot;
  folder: string;
  language: Language;
  busy: boolean;
  modifier: string;
  follow: string;
  save: (body: string) => Promise<boolean>;
  refresh: (state: Snapshot) => void;
};

export function Composer({ accounts, firstSend, consumed, actions, visit, state, folder, language, busy, modifier, follow, save, refresh }: Props) {
  const [plus, setPlus] = useState<HTMLDivElement | null>(null);
  const [more, setMore] = useState<HTMLDivElement | null>(null);
  const t = workspaceCopy[language];
  const a = agentCopy[language];
  const menu = useRef<HTMLDivElement>(null);
  const [transfer, setTransfer] = useState<Transfer>();
  const [agent, setAgent] = useState<AgentStatus>();
  const [stored, choose] = useState(() => loadChoice(state.chat!, false));
  const [preference] = useState(() => loadChoice(state.chat!));
  const [held, setHeld] = useState(false);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [infoNotice, setInfoNotice] = useState<string>();
  // A message waiting for its session, first for folder trust and then for the connection.
  const [queued, setQueued] = useState<"trust" | "connect">();
  const [billing, askBilling] = useState<{ method: string; session: string; action: AgentAction }>();
  const [trusting, askTrust] = useState<Provider>();
  const generation = useRef(0);
  const mutationSeq = useRef(0);
  const inFlight = useRef(false);
  const picker = useRef<HTMLInputElement>(null);
  const { body: draft, files, state: draftState, store } = useDraft(state.project!, state.chat!, folder);
  const history = useRecall(state.messages, store, language);
  const unavailable = draftState === "loading" || draftState === "stale";
  const q = queueCopy[language];
  const pendingProfile = useRef<string | undefined>(undefined);
  const resumeId = useRef<number | undefined>(undefined);
  const [preparing, setPreparing] = useState(false);
  const [fileError, setFileError] = useState<string>();
  const [dropping, setDropping] = useState(false);

  const ready = agent?.phase === "ready";
  const waiting = agent?.phase === "connecting" || agent?.phase === "running" ? agent.phase : null;
  const writing = state.messages.at(-1)?.status === "running";
  const live = agent && agent.phase !== "offline" ? agent : undefined;
  const liveProfile = live?.profile ?? live?.provider;
  const currentChat = state.chats.find(c => c.id === state.chat);
  const parent = currentChat?.parent;
  const ownTree = !!parent && !!currentChat.folder && !state.projects.some(p => p.folder === folder)
    && !state.chats.some(c => c.id !== state.chat && !c.archived && c.folder === folder);
  const bound = agent?.profiles?.find(p => profileKey(p) === agent.selected);
  const initial: Choice = stored ?? (!agent?.selected && !parent ? preference : undefined)
    ?? { profile: agent?.selected ?? undefined, provider: bound?.provider ?? live?.provider ?? providers.find(item => agent && !agent[item]) ?? "codex", access: live?.access ?? (parent ? "read" : "ask"), model: null };
  const choice: Choice = !parent ? initial : initial.profile || subagentSupported(agent, initial.provider)
    ? { ...initial, access: ownTree && initial.access === "ask" ? "ask" : "read" }
    : { provider: agent?.codex && !agent.claude ? "claude" : "codex", model: null, access: "read" };
  const key = choice.profile ?? choice.provider;
  const keyOf = (p: Provider) => p === choice.provider ? key : p;
  const trustRow = trusting && agent?.profiles?.find(p => profileKey(p) === keyOf(trusting));
  const allowed = (!parent || subagentSupported(agent, choice.provider)) && agent?.profiles?.some(p => p.provider === choice.provider && profileKey(p) === key && eligible(p,state.project!));
  const handoff = transfer?.profile === key ? transfer : undefined;
  const modelsOf = (provider: Provider) =>
    live?.profile === keyOf(provider) && live.phase !== "connecting" ? live.models.choices : knownModels(keyOf(provider));
  const session = live?.profile === key && permits(live, choice.access) ? live : undefined;
  const activeCapabilities = agent?.provider === choice.provider && agent.profile !== key ? undefined : providerCapabilities(agent, choice.provider);
  const models = modelsOf(choice.provider) ?? [];
  const model = models.find(item => item.id === (choice.model ?? session?.models.current))
    ?? (choice.model ? undefined : models.find(item => item.id === "default"));
  const effort = model?.efforts?.length
    ? choice.effort && model.efforts.includes(choice.effort) ? choice.effort
      : (model.id === session?.models.current ? session.effort : null) ?? model.defaultEffort
    : undefined;
  const locked = busy || pending || !state.available || !!state.chats.find(c => c.id === parent)?.archived;
  const supported = planSupported(activeCapabilities);
  const unverifiedReadOnly = choice.access === "read" && readOnlyUnverified(activeCapabilities);
  const canSubmit = (!choice.plan || supported) && !locked && !preparing && !unavailable && !queued && (!!draft.trim() || files.length > 0);
  const canWrite = canSubmit && !waiting && !writing;
  const canQueue = allowed && !agent?.stopping && live?.profile === key && !agent?.planning && !choice.plan && canSubmit && waiting === "running";

  const canSteer = canQueue && agent?.capabilities.steering === "supported" && !files.length && steerable(draft);
  const joins = canSteer && follow === "steer";

  async function request(action: AgentAction, current = agent): Promise<AgentStatus | undefined> {
    if ((action.type === "prompt" || action.type === "resume") && current?.billing_required && current.method && current.session) {
      askBilling({ method: current.method, session: current.session, action });
      return;
    }
    if (action.type === "status" && inFlight.current) return undefined;
    const sequence = ++generation.current;
    const mutation = action.type !== "status";
    if (mutation) {
      inFlight.current = true;
      mutationSeq.current = sequence;
      setPending(true);
    }
    try {
      const next = await agentRequest(state, action);
      if (action.type === "continueQuota") {
        if (action.continuation.draft_version) await store.load();
        const replacement = { provider: next.provider, profile: next.profile, access: next.access, model: next.models.current, plan: next.planning };
        choose(replacement);
        saveChoice(state.chat!, replacement);
        setHeld(false);
        setTransfer(undefined);
      }
      if (action.type === "resume") setTransfer(undefined);
      if (action.type === "answer") clearAnswers(action.id);
      if (action.type === "prompt" || action.type === "enqueue") {
        setHeld(false);
        setTransfer(undefined);
        if (action.type === "prompt" && action.draft_version) await store.load();
        else store.edit({ body: "", files: [] });
        setFileError(undefined);
      }
      if (sequence !== generation.current) return undefined;
      setAgent(next);
      setFailure(undefined);
      if (next.phase === "ready" || next.phase === "running") {
        rememberModels(next.profile ?? next.provider, next.models.choices);
        if (choice.reviewModel && next.phase === "ready" && next.profile === key && choice.model &&
            !next.models.choices.some(m => m.id === choice.model)) {
          const replacement = { ...choice, model: next.models.current, effort: undefined,
            plan: choice.plan && planSupported(next.capabilities) };
          choose(replacement);
          saveChoice(state.chat!, replacement);
          setInfoNotice(next.models.current ? "reviewModel" : "modelRequired");
        } else if (choice.plan && next.profile === key && !planSupported(next.capabilities)) {
          const cleared: Choice = { ...choice, plan: undefined, access: "read" };
          choose(cleared);
          saveChoice(state.chat!, cleared);
          setInfoNotice("planDisabled");
        }
      }
      if (action.type === "status" && (queued === "connect" || resumeId.current !== undefined) &&
          (pendingProfile.current !== key || next.profile !== key || next.selected !== key)) {
        resumeId.current = undefined;
        setQueued(undefined);
        setFailure("stale");
        return next;
      }
      if (action.type === "status" && resumeId.current !== undefined && next.phase !== "connecting") {
        const id = resumeId.current;
        resumeId.current = undefined;
        const head = next.queue[0];
        if (next.phase === "ready" && next.profile === key && head?.profile === key && head.id === id &&
            !quota(next.limits, head.provider, head.model, Date.now() / 1000, next.profiles?.find(p => profileKey(p) === key)?.quota).reached) {
          if (head.plan && !planSupported(next.capabilities)) {
            setFailure("planDisabled");
            return next;
          }
          return await request({ type: "resume", profile:key, id }, next);
        }
      }
      if (action.type === "status" && queued === "connect") {
        if (next.phase === "ready") {
          if (quota(next.limits, next.provider, choice.model ?? next.models.current, Date.now() / 1000, next.profiles?.find(p => profileKey(p) === key)?.quota).reached) {
            setHeld(true);
            setQueued(undefined);
            return next;
          }
          await prompt(next);
          return next;
        }
        if (next.phase === "offline") setQueued(undefined);
      }
      const changed = next.children?.some((child, i) => child.phase !== agent?.children?.[i]?.phase || child.comparison?.cleaned !== agent?.children?.[i]?.comparison?.cleaned);
      if (action.type === "fresh" || action.type === "connect" || (agent && (changed || next.turns !== agent.turns || next.session !== agent.session)) || action.type === "prompt" || next.phase === "running" || writing || agent?.phase === "running") {
        const data = await workspace({ type: "load" }, { project: state.project, chat: state.chat });
        if (sequence === generation.current) refresh(data);
      }
      return next;
    } catch (cause) {
      if (sequence === generation.current) {
        if (action.type === "prompt" && action.draft_version) await store.load();
        // A decision can arrive after the agent withdrew its request.
        if (action.type === "decide" || (action.type === "answer" && cause instanceof Error && cause.message === "stale")) {
          inFlight.current = false;
          setPending(false);
          return await request({ type: "status" });
        }
        resumeId.current = undefined;
        setQueued(undefined);
        setFailure(cause instanceof Error ? cause.message : "failed");
      }
      return undefined;
    } finally {
      if (mutation && mutationSeq.current === sequence) {
        inFlight.current = false;
        setPending(false);
      }
    }
  }

  async function prompt(status: AgentStatus) {
    setQueued(undefined);
    const effectiveModel = choice.model ?? status.models.current;
    const offered = status.models.choices.find(item => item.id === effectiveModel);
    if (status.profile !== key || status.provider !== choice.provider) return setFailure("stale");
    if (choice.model && !offered) {
      setFailure("modelUnavailable");
      return;
    }
    if (!effectiveModel && status.models.choices.length > 0) {
      setFailure("modelRequired");
      menu.current?.showPopover();
      return;
    }
    if (quota(status.limits, choice.provider, effectiveModel, Date.now()/1000,
      status.profiles?.find(p => profileKey(p) === key)?.quota).reached) {
      setHeld(true);
      return;
    }
    const allowsImages = offered?.images ?? status.images;
    if (!allowsImages && files.some(file => file.mime !== "text/plain")) {
      setFailure("noImages");
      return;
    }
    if (choice.reviewModel) {
      const label = effectiveModel ?? (language === "tr" ? "Sağlayıcı varsayılanı" : "Provider default");
      if (!confirm(language === "tr" ? label + " ile gönderilsin mi? Ücretlendirme değişebilir." : "Send using " + label + "? Billing may differ.")) return;
      pick({...choice, reviewModel:false});
    }
    // ACP agents only report levels for their current model.
    const level = [choice.effort, effort].find(value => value && offered?.efforts?.includes(value));
    await request({ type: "prompt", draft_version: !state.messages.length ? store.savedVersion || undefined : undefined, profile:key, provider: choice.provider, plan: choice.plan, body: draft, handoff, model: choice.model, effort: level,  access: choice.access,
      files: files.map(({ name, mime, data }) => ({ name, mime, data })) }, status);
  }

  function keep(next: Held[]) {
    store.edit({ files: next });
    setFileError(undefined);
  }

  async function attach(list: Iterable<File>) {
    const picked = [...list];
    const room = maxFiles - files.length;
    setPreparing(true);
    const results = await Promise.allSettled(picked.slice(0, room).map(prepare));
    setPreparing(false);
    keep([...store.read().files, ...results.flatMap(result => result.status === "fulfilled" ? [result.value] : [])]);
    const failed = results.find(result => result.status === "rejected");
    if (failed) setFileError(failed.reason instanceof Error ? failed.reason.message : "fileUnsupported");
    else if (picked.length > room) setFileError("fileCount");
  }

  async function connect(provider: Provider, send: boolean) {
    if (parent && !subagentSupported(agent, provider)) return;
    const target = keyOf(provider);
    const row = agent?.profiles?.find(p => profileKey(p) === target && eligible(p,state.project!));
    if (!row) { setQueued(undefined); resumeId.current = undefined; return setFailure("stale"); }
    const switching = !!agent?.selected && agent.selected !== target;
    if (switching && !confirm(language === "tr" ? row.name + " profiline geçilsin mi? Mesaj gönderilmeyecek." : "Switch to " + row.name + "? No message will be sent.")) {
      setQueued(undefined);
      resumeId.current = undefined;
      return;
    }
    if (switching) { send = false; resumeId.current = undefined; setTransfer(undefined); }
    trust(target, folder, state.project!);
    const resolved = choice.provider !== provider
      ? resolveChoice(choice, { provider, access: choice.access, model: null }, providerCapabilities(agent, provider), !!parent && !ownTree)
      : { choice, planDisabled: false };
    const nextAccess = resolved.choice.access;
    if (choice.provider !== provider) pick({ provider, access: nextAccess, model: null });
    if (live) {
      const after = await request({ type: "disconnect", profile: live.profile ?? live.provider });
      if (!after || after.phase !== "offline") return;
    }
    if (choice.reviewModel && target === key && send) {
      send = false;
      setInfoNotice("reviewModel");
    }
    pendingProfile.current = target;
    setQueued(send ? "connect" : undefined);
    await request({ type: "connect", profile:target, previous:agent?.selected ?? undefined, provider, access: nextAccess });
  }

  function pick(next: Choice) {
    if (parent && !subagentSupported(agent, next.provider)) return;
    const { choice: resolved, planDisabled } = resolveChoice(choice, next, providerCapabilities(agent, next.provider), !!parent && !ownTree);
    if ((resolved.profile ?? resolved.provider) !== key) { setTransfer(undefined); setQueued(undefined); resumeId.current = undefined; }
    setHeld(false);
    choose(resolved);
    setFailure(undefined);
    setInfoNotice(planDisabled ? "planDisabled" : undefined);
    saveChoice(state.chat!, resolved);
  }

  function resume() {
    const first = agent?.queue[0];
    if (!first || !agent) return;
    if (first.profile !== key || first.provider !== choice.provider || first.access !== choice.access || !isTrusted(key, folder, state.project!)) {
      setFailure("reconnectQueue");
      menu.current?.showPopover();
      return;
    }
    if (first.plan && ready && !planSupported(agent.capabilities)) {
      setFailure("planDisabled");
      return;
    }
    const route = resumeRoute(ready ? session : undefined, first.access, handoff?.session);
    if (route === "review") return setFailure("reviewQueue");
    if (handoff && !confirm(language === "tr" ? "İncelenen handoff’u sıradaki isteğe ekleyip gönder?" : "Send the next queued request with the reviewed handoff?")) return;
    if (route === "send") void request({ type: "resume", profile:key, id: first.id, handoff });
    else {
      resumeId.current = first.id;
      void connect(choice.provider, false);
    }
  }

  function send(other = false) {
    if (canQueue) {
      const runningModel = agent?.models.choices.find(item => item.id === agent.models.current);
      if (!(runningModel?.images ?? agent?.images) && files.some(file => file.mime !== "text/plain")) return setFailure("noImages");
      void request({ type: "enqueue", profile:key, body: draft, files, steer: canSteer && joins !== other });
      return;
    }
    if (!canWrite || !agent || !allowed) return;
    if (session && ready) void prompt(session);
    else if (isTrusted(key, folder, state.project!)) void connect(choice.provider, true);
    else {
      setQueued("trust");
      askTrust(choice.provider);
    }
  }

  const begin = useEffectEvent(() => {
    consumed();
    // Only send the newly created, unchanged draft in this mounted view. Never replay on reload.
    if (store.savedVersion === 1 && !state.messages.length && canWrite && allowed) send();
  });
  useEffect(() => {
    if (firstSend && agent && !busy && draftState === "saved") begin();
  }, [firstSend, agent, busy, draftState]);

  const check = useEffectEvent(() => { void request({ type: "status" }); });
  useEffect(() => {
    check();
    return () => { generation.current++; };
  }, []);
  const monitoring = agent?.children?.some(c => c.phase === "running" || c.phase === "connecting");
  useEffect(() => {
    if (pending || (failure && !waiting)) return;
    // A paired device or a schedule can start work here while this window is idle.
    const timer = setTimeout(() => check(), waiting || writing ? 450 : monitoring ? 1250 : 2000);
    return () => clearTimeout(timer);
  }, [agent, state, monitoring, pending, waiting, writing, failure]);
  const refreshQuota = useEffectEvent(() => {
    if (agent && !pending && !waiting && !queued && !writing && !failure) check();
  });
  useEffect(() => {
    const focus = () => refreshQuota();
    window.addEventListener("focus", focus);
    return () => window.removeEventListener("focus", focus);
  }, []);

  const slash = useSlash({
    project: state.project!, chat: state.chat!, folder, language, draft, provider: choice.provider, commands: session?.commands,
    planning: !!choice.plan, supported, enabled: !locked && !unavailable && !queued && !waiting && !writing,
    edit: body => store.edit({ body }), plan: plan => pick({ ...choice, plan, access: "read" }),
    model: () => menu.current?.showPopover(),
  });
  const mention = useMention({ project: state.project!, chat: state.chat!, folder, language, draft,
    enabled: !locked && !unavailable && !queued && !preparing, edit: body => store.edit({ body }) });
  const refreshCommands = useEffectEvent(() => {
    if (session?.phase === "ready" && !pending && !queued) check();
  });
  useEffect(() => {
    if (slash.open) refreshCommands();
  }, [slash.open]);
  const notice = failure ?? (agent?.profile === key ? agent.error : undefined);
  const shownInHistory = notice && state.messages.at(-1)?.status === notice;
  const canAttach = !preparing && !unavailable && !busy && !pending && !queued;
  const bridge = useContext(PanelBridge);
  const subagents = <Subagents state={state} parent={parent} agent={agent} language={language} visit={visit}
    refresh={() => void request({ type: "status" })} disabled={pending || busy || !!queued} />;
  return <>
    {!!live?.approvals.length && <ApprovalCard approvals={live.approvals} busy={pending} language={language}
      repeats decide={(id, allow, always) => { void request({ type: "decide", profile: live.profile ?? live.provider, id, allow, always }); }} />}
    <form className="composer" data-drop={dropping} onSubmit={event => { event.preventDefault(); send(); }}
    onDragOver={event => {
      if (!canAttach || !event.dataTransfer.types.includes("Files")) return;
      event.preventDefault();
      setDropping(true);
    }}
    onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropping(false); }}
    onDrop={event => {
      setDropping(false);
      if ((event.target as Element).closest(".questions")) { event.preventDefault(); return; }
      if (!canAttach || !event.dataTransfer.files.length) return;
      event.preventDefault();
      void attach(event.dataTransfer.files);
    }}
    onPaste={event => {
      if ((event.target as Element).closest("dialog, .questions") || !canAttach || !event.clipboardData.files.length) return;
      event.preventDefault();
      void attach(event.clipboardData.files);
    }}>
    {billing && <Billing language={language} method={billing.method} close={() => askBilling(undefined)}
      accept={async () => {
        askBilling(undefined);
        const next = await request({ type: "confirmBilling", profile: key, method: billing.method, session: billing.session });
        if (next) await request(billing.action, next);
      }} />}
    {trusting && <TrustFolder language={language} agent={agent} provider={trusting} folder={folder} access={choice.access}
      name={trustRow?.name} executable={trustRow?.executable} disabled={locked || !!waiting}
      sending={queued === "trust" && (!agent?.selected || agent.selected === keyOf(trusting))}
      accept={() => {
        const sending = queued === "trust" && trusting === choice.provider;
        askTrust(undefined);
        void connect(trusting, sending);
      }}
      close={() => { askTrust(undefined); if (queued === "trust") setQueued(undefined); }} />}
    <ActionSlots value={{ plus, more: actions === undefined ? more : actions }}>
    {bridge.card && bridge.openAgents && !!agent?.children?.length && createPortal(
      <AgentCard state={state} agent={agent} language={language} visit={visit} open={bridge.openAgents}
        disconnect={!live || locked || waiting || writing || queued ? undefined : () => void request({ type: "disconnect", profile: liveProfile, idle_only: true })} />, bridge.card)}
    {bridge.agents ? createPortal(subagents, bridge.agents) : parent || !bridge.card ? subagents : null}
    {agent && !allowed && <small role="alert">{language === "tr" ? "Profil kullanılamıyor. Model menüsünden uygun bir profil seç." : "Profile unavailable. Choose an eligible profile in the model menu."}</small>}
    {agent && allowed && !waiting && !writing && <QuotaNotice request={request} agent={agent} choice={choice} language={language}
      model={choice.model ?? session?.models.current ?? null} held={held && !!(draft || files.length)} pick={pick} disabled={locked || !!queued}
      state={state} continuation={!parent && !preparing && (agent.queue.length || (draft.trim() || files.length) && store.savedVersion)
        ? {body:draft, files:files.map(({name,mime,data})=>({name,mime,data})), draft_version:store.savedVersion} : undefined}
      hasHistory={state.messages.some(m => m.status)} />}
    {!!agent?.queue.length && <Followups agent={agent} request={request} resume={resume} language={language} busy={locked || (!!choice.plan && !agent.queue[0].plan)} />}
    {live?.question && <Questions key={live.question.id} form={live.question} language={language} busy={pending}
      send={answers => void request({ type: "answer", profile: live.profile ?? live.provider, id: live.question!.id, answers })} />}
    <Action><button type="button" className="attach" title={a.attach} aria-label={a.attach} disabled={!canAttach}
        onClick={() => picker.current?.click()}><Icon name="clip" />{a.attach}</button></Action>
    <div className="planning">
    <Planning child={!!parent} language={language} messages={state.messages} draft={draft}
      active={!!choice.plan} supported={supported} disabled={!!waiting || writing || locked || !!queued || unavailable || preparing}
      toggle={() => pick({ ...choice, plan: !choice.plan, access: "read" })}
      prepare={(body, revise) => {
        pick({ ...choice, plan: revise, access: revise ? "read" : "ask" });
        store.edit({ body });
      }} />
    {!parent && <Objective state={state} language={language} disabled={locked || !!queued} refresh={refresh} />}
    {!parent && <Compare state={state} language={language} profiles={agent?.profiles ?? []}
      store={store} disabled={locked || !!queued || preparing || !!waiting || writing || !!handoff}
      refresh={() => void request({ type: "status" })} />}
    <Handoff state={state} key={key} messages={state.messages} provider={choice.provider} language={language}
        session={live?.profile === key && ready ? live : undefined}
        restart={async () => {
          if (!live) return;
          const closed = await request({ type: "fresh", session: live?.session, profile: key });
          if (closed?.phase === "offline") await request({ type: "connect", profile: key, provider: live.provider, access: live.access });
        }}
        fresh={() => void request({ type: "fresh", session: live?.session, profile: liveProfile ?? key })}
        value={handoff} change={value => setTransfer(value && {...value, profile:key})} disabled={locked || !!queued || !!waiting || writing} />
    </div>
    {!!files.length && <HeldFiles files={files} language={language}
      remove={canAttach ? key => keep(files.filter(file => file.key !== key)) : undefined} />}
    {slash.menu || mention.menu}
    <textarea {...slash.input} {...mention.input} onSelect={mention.select} onChange={event => { mention.change(); slash.input.onChange(event); }} value={draft} maxLength={120000} placeholder={t.message} aria-label={t.message}
      readOnly={unavailable || busy || pending || queued === "connect"} onBlur={() => { slash.input.onBlur(); mention.leave(); store.flush(); }}
      onKeyDown={event => {
        if (slash.keyDown(event) || mention.keyDown(event)) return;
        if (!unavailable && !locked && !queued && !preparing) history.recall(event);
        if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
        const other = event.ctrlKey || event.metaKey;
        const keyboard = matchMedia("(pointer: fine)").matches;
        if (!other && !keyboard) return;
        event.preventDefault();
        send(other && keyboard);
      }} />
    {state.messages.at(-1)?.status === "interrupted" && !waiting && <div className="agent-notice" role="status">
      {ready ? (language === "tr" ? "Oturum hazır. Yeni mesajını yazabilirsin." : "Session ready. Write your next message.")
        : <button type="button" disabled={locked} onClick={() => menu.current?.showPopover()}>
          {language === "tr" ? "Devam etmek için bağlantı seç" : "Choose a connection to continue"}
        </button>}
    </div>}
    {history.error && <small role="alert">{history.error}</small>}
    {draftState === "saving" && <small className="draft-status" role="status">{q.saving}</small>}
    {(draftState === "failed" || draftState === "stale") && <button className="agent-notice" type="button"
      onClick={draftState === "failed" ? store.flush : store.load}>{q[draftState]}</button>}
    {live?.mcp_warnings?.map(([name, reason]) => <div key={name} className="agent-notice" role="status">MCP · {name} · {language === "tr"
      ? { limit: "32 sunucu sınırına ulaşıldı.", variable: "Ortam değişkeni eksik veya geçersiz.", command: "Komut bulunamadı.", unsupported: "Bu ajan bağlantı türünü desteklemiyor.", failed: "Sunucu bağlantısı doğrulanamadı." }[reason]
      : { limit: "Reached the 32 server limit.", variable: "Missing or invalid environment variable.", command: "Command not found.", unsupported: "Connection type unsupported by this agent.", failed: "Could not verify the server connection." }[reason]}</div>)}
    {!!live?.omitted_skills && <div className="agent-notice" role="status">{live.omitted_skills} {language === "tr" ? "Skill listeye sığmadı. / menüsünden seçebilirsin." : "skills omitted due to the size limit. Choose them from /."}</div>}
    {notice && !shownInHistory && notice !== "unconfigured" && <div className="agent-notice" role="status">
      {notice === "reconnectQueue" ? q.reconnect : agentNotice(language, notice)}
      {failure && <button type="button" onClick={() => request({ type: "status" })}>{t.refresh}</button>}
    </div>}
    {infoNotice && <div className="agent-notice" role="status">{agentNotice(language, infoNotice)}</div>}
    {unverifiedReadOnly && !waiting && <div className="agent-notice" role="status">{agentNotice(language, "readOnlyUnverified")}</div>}
    {fileError && <div className="agent-notice" role="alert">{agentNotice(language, fileError)}</div>}
    <div className="composer-controls">
      <ActionMenu label={language === "tr" ? "Ekle" : "Add"} slot={setPlus} />
      {actions === undefined && <ActionMenu more label={t.more} slot={setMore} />}
      {choice.plan && <button type="button" className="mode-chip" disabled={locked || !!waiting || writing || !!queued}
        onClick={() => pick({ ...choice, plan: false, access: "read" })}>Plan <Icon name="close" /></button>}
      {state.objective && !state.objective.paused && <button className="mode-chip" type="button" title={state.objective.text}
        disabled={locked || !!queued} onClick={async () => {
          try { refresh(await workspace({ type: "objective", text: null, paused: false }, { project: state.project, chat: state.chat }, state.revision)); }
          catch { setFailure("stale"); }
        }}>{language === "tr" ? "Hedef" : "Goal"} <Icon name="close" /></button>}
      {handoff && <button className="mode-chip" type="button" onClick={() => setTransfer(undefined)}>
        Handoff <Icon name="close" /></button>}
      {live && <ContextUse session={live} language={language} />}
      <input ref={picker} type="file" multiple hidden onChange={event => {
        void attach(event.target.files ?? []);
        event.target.value = "";
      }} />
      <Action more><button type="button" className="local-save" title={a.local} aria-label={a.local} disabled={!canWrite || !!files.length || !!handoff}
        onClick={async () => { if (await save(draft)) store.edit({ body: "" }); }}><Icon name="note" />{a.local}</button></Action>
      {(!canWrite || !!files.length || !!handoff) && <Action more><small>
        {language === "tr" ? "Not için yalnızca metin yaz ve ajanın durmasını bekle." : "Notes require text only and an idle agent."}
      </small></Action>}
      <SavedPrompts language={language} store={store} disabled={locked || preparing || !!queued || draftState !== "saved"} />
      {waiting === "connecting" && <small role="status">{a.connecting}</small>}
      <div className="submit-actions">
        <ModelMenu ownTree={ownTree} project={state.project!} child={!!parent} language={language} menu={menu} agent={agent} choice={choice} model={model} effort={effort}
          modelsOf={modelsOf} waiting={!!waiting} locked={locked}
          fresh={!session && state.messages.length > 0} modifier={modifier} pick={pick}
          accounts={accounts} rescan={() => { if (!waiting) void request({ type: "rescan" }); }}
          connect={provider => {
            if (isTrusted(keyOf(provider), folder, state.project!)) return void connect(provider, false);
            menu.current?.hidePopover();
            askTrust(provider);
          }}
          disconnect={() => request({ type: "disconnect", profile: liveProfile ?? key })} />
        {canQueue && <button className="queue-add" type="submit" title={canSteer ? q.other.replace("#", modifier) + (joins ? q.add : q.join) : undefined}>
          <Icon name={joins ? "enter" : "up"} />{joins ? q.join : q.add}</button>}
        {waiting && agent?.stopping && agent.session ? <button className="force-stop" type="button" disabled={pending}
          onClick={() => void request({ type: "forceStop", profile: liveProfile, session: agent.session! })}>{a.forceStop}</button>
          : waiting ? <button className="send stop" type="button" title={a.stop} aria-label={a.stop} disabled={pending}
          onClick={() => { resumeId.current = undefined; setQueued(undefined); void request({ type: "cancel", profile: liveProfile }); }}><Icon name="stop" /></button>
          : <button className="send" title={a.send + " · Enter"} aria-label={a.send} disabled={!canWrite || !agent || !allowed}><Icon name="up" /></button>}
      </div>
    </div>
    </ActionSlots>
  </form></>;
}
