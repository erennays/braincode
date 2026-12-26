import { Checkpoint } from "./Checkpoint";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { SentFile } from "./Attachments";
import { StepGroup, timeline } from "./Steps";
import { workspaceCopy } from "./workspaceCopy";
import { agentCopy, agentNotice } from "./agentCopy";
import type { Language } from "./language";
import type { Chat, MessageHit, Snapshot } from "./workspaceApi";

export function loadPins(chat: number): Set<number> {
  try {
    const ids = JSON.parse(localStorage.getItem("braincode.pins." + chat) ?? "[]");
    if (Array.isArray(ids)) return new Set(ids.filter(id => Number.isSafeInteger(id) && id > 0));
  } catch { /* Ignore unavailable storage or an invalid preference. */ }
  return new Set();
}

type Props = {
  language: Language;
  clock: string;
  chat: Chat;
  messages: Snapshot["messages"];
  highlight?: MessageHit;
};

export function History({ language, clock, chat, messages, highlight }: Props) {
  const t = workspaceCopy[language];
  const end = useRef<HTMLDivElement>(null);
  const [pins, setPins] = useState(() => loadPins(chat.id));
  const [selected, select] = useState<number>();
  const retained = messages.filter(message => pins.has(message.id));
  const index = retained.findIndex(message => message.id === selected);

  function toggle(id: number) {
    const next = new Set(pins);
    if (!next.delete(id)) next.add(id);
    setPins(next);
    select(next.has(id) ? id : undefined);
    try {
      const key = "braincode.pins." + chat.id;
      if (next.size) localStorage.setItem(key, JSON.stringify([...next]));
      else localStorage.removeItem(key);
    } catch { /* The selection still works for this conversation view. */ }
  }

  function jump(id: number) {
    select(id);
    const article = document.getElementById("message-" + id);
    article?.focus({ preventScroll: true });
    article?.scrollIntoView({ block: "start" });
  }

  function step(direction: number) {
    const start = index === -1 && direction < 0 ? 0 : index;
    jump(retained[(start + direction + retained.length) % retained.length].id);
  }

  useEffect(() => {
    const match = highlight && document.getElementById("message-match");
    if (match) {
      match.focus({ preventScroll: true });
      match.scrollIntoView({ block: "center" });
    } else {
      end.current?.scrollIntoView({ block: "nearest" });
    }
  }, [messages.length, highlight]);

  return <>
    {retained.length > 0 && <div className="pins" role="group" aria-label={t.pins}>
      <Icon name="pin" />
      <select aria-label={t.pins} value={index < 0 ? "" : selected} onChange={e => jump(Number(e.target.value))}>
        <option value="" disabled>{t.pins} ({retained.length})</option>
        {retained.map((message, i) => <option key={message.id} value={message.id}>
          {i + 1}/{retained.length} · {message.body.slice(0, 95).trim() || agentCopy[language].agent}
        </option>)}
      </select>
      <button className="square pin-previous" title={t.previousPin} aria-label={t.previousPin} onClick={() => step(-1)}>
        <Icon name="right" />
      </button>
      <button className="square pin-next" title={t.nextPin} aria-label={t.nextPin} onClick={() => step(1)}>
        <Icon name="right" />
      </button>
    </div>}
    <div className="history">
      {!messages.length && <div className="empty">
        <h1>{chat.title}</h1>
      </div>}
      {messages.map(m => <article key={m.id} id={"message-" + m.id} className={m.status ? undefined : "mine"} tabIndex={-1}>
        <div className="author">{m.status ? agentCopy[language].agent : t.you}
          {m.model && <small className="truncate">{m.model}</small>}
          <time dateTime={new Date(m.created * 1000).toISOString()}>
            {new Date(m.created * 1000).toLocaleString(language, { dateStyle: "medium", timeStyle: "short", hour12: clock === "auto" ? undefined : clock === "12" })}
          </time>
          <button className="square message-pin" aria-pressed={pins.has(m.id)}
            title={pins.has(m.id) ? t.unpinMessage : t.pinMessage}
            aria-label={pins.has(m.id) ? t.unpinMessage : t.pinMessage} onClick={() => toggle(m.id)}>
            <Icon name="pin" />
          </button>
        </div>
        {m.attachments && <div className="sent-files">{m.attachments.map(file => <SentFile key={file.id} info={file} chat={chat.id} />)}</div>}
        {!m.body && m.attachments ? null : m.steps && highlight?.id !== m.id ? timeline(m.body, m.steps).map((part, i) => typeof part === "string"
          ? <div key={i} className="message-body">{part}</div>
          : <StepGroup key={i} steps={part} live={m.status === "running"} language={language} />) : <div className="message-body">{highlight?.id === m.id ? <>
          {m.body.slice(0, highlight.start)}
          <mark id="message-match" tabIndex={-1}>{highlight.matched}</mark>
          {m.body.slice(highlight.start + highlight.matched.length)}
        </> : m.body}</div>}
        {m.status && m.status !== "complete" && <small role="status">{agentNotice(language, m.status)}</small>}
        {m.checkpoint && m.status !== "running" && <Checkpoint chat={chat} message={m.id} language={language} state={m.checkpoint} />}
      </article>)}
      <div ref={end} />
    </div>
  </>;
}
