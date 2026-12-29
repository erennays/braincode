import { CompareResults, activeRun, type Child } from "./CompareResults";
import { ApprovalCard } from "./Steps";
import { useState } from "react";
import { agentCopy, agentNotice } from "./agentCopy";
import { appendDraft } from "./drafts";
import type { Language } from "./language";
import { clearAnswers, Questions } from "./Questions";
import { agentRequest, type AgentAction, type AgentStatus, type Snapshot } from "./workspaceApi";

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
      <button type="button" disabled={locked} onClick={() => visit(child.id)}>↳ {title(child.id) ?? child.id}</button>
      <small>{child.phase === "paused" ? (language === "tr" ? "Duraklatıldı · Taslak hazır" : "Paused · Draft ready") : child.phase === "idle" ? t.idle : child.phase === "complete" ? t.complete : agentNotice(language, child.phase)}</small>
      {(child.phase === "running" || child.phase === "connecting") &&
        <button type="button" disabled={locked} onClick={() => act([child], { type: "cancel" })}>{a.stop}</button>}
      {!!child.approvals.length && <>
        <div dir="ltr">{child.folder}</div>
        <ApprovalCard approvals={child.approvals} busy={locked} language={language}
          repeats decide={(id, allow, always) => act([child], { type: "decide", id, allow, always })} />
      </>}
      {child.question && <Questions key={child.question.id} form={child.question} language={language} busy={locked}
        send={answers => act([child], { type: "answer", id: child.question!.id, answers })} />}
      {child.result && <details><summary>{child.result}</summary>
        <button type="button" disabled={locked} onClick={() => setError(!appendDraft(state.chat!, title(child.id) + "\n" + child.result))}>{t.quote}</button>
      </details>}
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

  </section>;
}
