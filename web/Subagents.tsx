import { CompareResults, activeRun, type Child } from "./CompareResults";
import { ApprovalCard } from "./Steps";
import { useState } from "react";
import { agentCopy, agentNotice } from "./agentCopy";
import { appendDraft } from "./drafts";
import type { Language } from "./language";
import { clearAnswers, Questions } from "./Questions";
import { agentRequest, type AgentAction, type AgentStatus, type Snapshot } from "./workspaceApi";

import { CardMenu } from "./CardMenu";
import { Icon } from "./Icon";
import { ProviderLogo } from "./Logo";
import { providers } from "./agents";
import { ago } from "./ago";
import { readDevice, writeDevice } from "./device";
import { duration } from "./Steps";

const activeChild = (child: Child) => activeRun(child) || !!child.question || !!child.approvals.length;
const failedChild = (child: Child) => !activeChild(child) && !["complete", "idle", "paused", "cancelled"].includes(child.phase);

type ListProps = { agent: AgentStatus; state: Snapshot; language: Language; visit: (id: number) => void };

function AgentRow({ agent, state, language, visit, child, detailed, disabled }: ListProps & {
  child: Child; detailed?: boolean; disabled?: boolean;
}) {
  const tr = language === "tr";
  const t = copy[language];
  const failed = failedChild(child);
  const title = state.chats.find(c => c.id === child.id)?.title ?? String(child.id);
  const id = child.profile?.split("@")[0];
  const provider = agent.profiles?.find(p => p.id === id)?.provider ?? providers.find(p => p === id);
  const status = child.question || child.approvals.length ? (tr ? "Yanıt bekliyor" : "Waiting")
    : child.phase === "complete" ? t.complete : child.phase === "idle" ? t.idle
    : child.phase === "paused" ? (tr ? "Duraklatıldı · Taslak hazır" : "Paused · Draft ready") : agentNotice(language, child.phase);
  const relative = child.ended == null ? "" : ago(child.ended, Date.now() / 1000, language);
  const time = child.seconds == null ? "" : duration(child.seconds, language);
  return <button type="button" className="agent-row" disabled={disabled} onClick={() => visit(child.id)}
    title={title + " · " + status} aria-label={title + " · " + status + " " + time}>
    <span className="agent-symbol" data-status={failed ? "failed" : child.phase}>
      {provider ? <ProviderLogo provider={provider} /> : <Icon name="robot" />}
    </span>
    <span className="agent-title"><span className="truncate">{title}</span>
      {detailed && <small className="truncate">{[child.model, failed ? status : child.result || status].filter(Boolean).join(" · ")}</small>}
    </span>
    <span className="agent-time">
      {failed ? <small className="agent-error">{tr ? "Başarısız" : "Failed"}</small> : child.phase !== "complete" && <small>{status}</small>}
      {(detailed || !failed) && time && <small>{time}</small>}
      {detailed && relative && <small>{relative}{!["now", "şimdi"].includes(relative) && (tr ? " önce" : " ago")}</small>}
    </span>
  </button>;
}

export function AgentCard({ disconnect, open, ...props }: ListProps & { disconnect?: () => void; open: () => void }) {
  const [expanded, expand] = useState(() => readDevice("previousAgents") === true);
  const [all, showAll] = useState(false);
  const { language, agent } = props;
  const tr = language === "tr";
  const children = agent.children ?? [];
  const previous = children.filter(child => !activeChild(child));
  const failed = previous.filter(failedChild).length;
  const row = (child: Child) => <AgentRow key={child.id} {...props} child={child} />;
  const title = copy[language].title;
  return <>
    <hr />
    <div className="agent-heading"><small>{title}</small>
      <button className="square" title={title} aria-label={title} onClick={open}><Icon name="panelRight" /></button>
      <CardMenu more label={tr ? "Diğer seçenekler" : "More options"}>
        <button disabled={!disconnect} onClick={disconnect}>{tr ? "Ajan oturumunun bağlantısını kes" : "Disconnect agent session"}</button>
      </CardMenu>
    </div>
    {children.filter(activeChild).map(row)}
    {!!previous.length && <button className="agent-row" aria-expanded={expanded} onClick={() => {
      expand(!expanded); writeDevice("previousAgents", !expanded); showAll(false);
    }}>
      <Icon name="robot" /><span className="truncate">{tr ? "Önceki ajanlar" : "Previous agents"}</span>
      {!!failed && <small className="agent-error">{failed} {tr ? "başarısız" : "failed"}</small>}
      <small>{previous.length}</small><Icon name={expanded ? "down" : "right"} />
    </button>}
    {expanded && previous.slice(0, all ? undefined : 6).map(row)}
    {expanded && !all && previous.length > 6 && <button className="agent-row" onClick={() => showAll(true)}>
      <Icon name="add" />{previous.length - 6} {tr ? "tane daha göster" : "more"}</button>}
  </>;
}

const copy = {
  en: { archived: "Restore the parent conversation to continue.", parent: "Parent", title: "Subagents", idle: "No task sent", complete: "Complete", quote: "Add excerpt to draft", stop: "Stop all subagents" },
  tr: { archived: "Devam etmek için ana sohbeti arşivden çıkar.", parent: "Ana sohbet", title: "Subagent’lar", idle: "Görev gönderilmedi", complete: "Tamamlandı", quote: "Alıntıyı taslağa ekle", stop: "Tüm subagent’ları durdur" },
};

export function Subagents({ state, parent, agent, language, visit, refresh, disabled }: {
  state: Snapshot; parent?: number; agent?: AgentStatus; language: Language;
  visit: (id: number) => void; refresh: () => void; disabled: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const t = copy[language];
  const a = agentCopy[language];
  const children = agent?.children ?? [];
  const active = children.filter(activeRun);
  const title = (id: number) => state.chats.find(c => c.id === id)?.title;
  const locked = pending || disabled;
  const scoped = (child: Child, action: AgentAction): AgentAction =>
    child.profile ? { ...action, profile: child.profile } : action;
  async function act(targets: Child[], action: AgentAction) {
    setPending(true);
    setError(false);
    try {
      await Promise.all(targets.map(child => agentRequest({ ...state, chat: child.id }, scoped(child, action))));
      if (action.type === "answer") clearAnswers(action.id);
    } catch { setError(true); }
    finally { setPending(false); refresh(); }
  }
  if (parent && state.chats.find(c => c.id === parent)?.archived) return <small>{t.archived}</small>;
  if (parent) return <div className="subagents">
    <button type="button" disabled={locked} onClick={() => visit(parent)}>↑ {t.parent} · {title(parent)}</button>
  </div>;
  if (!children.length) return null;
  function card(child: Child) {
    return <div key={child.id}>
      <div className="agent-entry">
        <AgentRow detailed state={state} agent={agent!} language={language} visit={visit} child={child} disabled={locked} />
        {child.result && <button className="square" type="button" title={t.quote} aria-label={t.quote} disabled={locked}
          onClick={() => setError(!appendDraft(state.chat!, title(child.id) + "\n" + child.result))}><Icon name="quote" /></button>}
      </div>
      {(child.phase === "running" || child.phase === "connecting") &&
        <button type="button" disabled={locked} onClick={() => act([child], { type: "cancel" })}>{a.stop}</button>}
      {!!child.approvals.length && <>
        <div dir="ltr">{child.folder}</div>
        <ApprovalCard approvals={child.approvals} busy={locked} language={language}
          repeats decide={(id, allow, always) => act([child], { type: "decide", id, allow, always })} />
      </>}
      {child.question && <Questions key={child.question.id} form={child.question} language={language} busy={locked}
        send={answers => act([child], { type: "answer", id: child.question!.id, answers })} />}
    </div>;
  }
  const groups = new Map<string, Child[]>();
  for (const child of children) {
    if (!child.comparison) continue;
    const key = child.comparison.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.unshift(child);
  }
  return <section className="subagents">
    <strong>{t.title} ({children.length})</strong>
    {active.length > 1 && (groups.size !== 1 || children.some(c => !c.comparison)) && <button type="button" disabled={locked}
      onClick={() => act(active, { type: "cancel" })}>{t.stop}</button>}
    {error && <span role="alert">{a.failed}</span>}
    {Array.from(groups, ([id, runs]) => <CompareResults key={id} runs={runs} state={state} language={language}
      refresh={refresh} disabled={locked} render={card} stop={targets => act(targets, { type: "cancel" })} />)}
    {children.filter(child => !child.comparison).map(card)}
    <footer>{children.filter(c => c.phase === "complete").length} {language === "tr" ? "bitti" : "done"} · {children.filter(failedChild).length} {language === "tr" ? "başarısız" : "failed"} · {children.length} {language === "tr" ? "toplam" : "total"}</footer>

  </section>;
}
