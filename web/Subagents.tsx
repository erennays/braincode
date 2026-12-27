import { useState } from "react";
import { agentCopy, agentNotice } from "./agentCopy";
import { appendDraft } from "./drafts";
import type { Language } from "./language";
import { clearAnswers, Questions } from "./Questions";
import { agentRequest, type AgentAction, type AgentStatus, type Snapshot } from "./workspaceApi";

const copy = {
  en: { archived: "Restore the parent conversation to continue.", parent: "Parent", title: "Subagents", idle: "No task sent", complete: "Complete", quote: "Add excerpt to draft", stop: "Stop all subagents" },
  tr: { archived: "Devam etmek için ana sohbeti arşivden çıkar.", parent: "Ana sohbet", title: "Alt ajanlar", idle: "Görev gönderilmedi", complete: "Tamamlandı", quote: "Alıntıyı taslağa ekle", stop: "Tüm alt ajanları durdur" },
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
  const active = children.filter(c => c.phase === "running" || c.phase === "connecting");
  const title = (id: number) => state.chats.find(c => c.id === id)?.title;
  const locked = pending || disabled;
  async function act(ids: number[], action: AgentAction) {
    setPending(true);
    setError(false);
    try {
      await Promise.all(ids.map(chat => agentRequest({ ...state, chat }, action)));
      if (action.type === "answer") clearAnswers(action.id);
    } catch { setError(true); }
    finally { setPending(false); refresh(); }
  }
  if (parent && state.chats.find(c => c.id === parent)?.archived) return <small>{t.archived}</small>;
  if (parent) return <div className="subagents">
    <button type="button" disabled={locked} onClick={() => visit(parent)}>↑ {t.parent} · {title(parent)}</button> · {a.levels.read}
  </div>;
  if (!children.length) return null;
  return <section className="subagents">
    <strong>{t.title} ({children.length})</strong>
    {active.length > 1 && <button type="button" disabled={locked}
      onClick={() => act(active.map(c => c.id), { type: "cancel" })}>{t.stop}</button>}
    {error && <span role="alert">{a.failed}</span>}
    {children.map(({ id, phase, question, result }) => <div key={id}>
      <button type="button" disabled={locked} onClick={() => visit(id)}>↳ {title(id) ?? id}</button>
      <small>{phase === "idle" ? t.idle : phase === "complete" ? t.complete : agentNotice(language, phase)}</small>
      {(phase === "running" || phase === "connecting") &&
        <button type="button" disabled={locked} onClick={() => act([id], { type: "cancel" })}>{a.stop}</button>}
      {question && <Questions key={question.id} form={question} language={language} busy={locked}
        send={answers => act([id], { type: "answer", id: question.id, answers })} />}
      {result && <details><summary>{result}</summary>
        <button type="button" disabled={locked} onClick={() => setError(!appendDraft(state.chat!, title(id) + "\n" + result))}>{t.quote}</button>
      </details>}
    </div>)}
  </section>;
}
