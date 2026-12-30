import { providerNames } from "./agents";
import type { Provider } from "./workspaceApi";
import { standalone } from "./standalone";
import { ObjectiveBlock } from "./Objective";
import { Fragment } from "react";
import { Recovery } from "./BrainRecovery";
import { planningCopy } from "./Planning";
import { Checkpoint } from "./Checkpoint";
import { useEffect, useRef, useState } from "react";
import { CopyText } from "./CopyText";
import { Icon } from "./Icon";
import { SentFile } from "./Attachments";
import { Jumps } from "./Jumps";
import { Quote } from "./Quote";
import { Reply } from "./Reply";
import { workspaceCopy } from "./workspaceCopy";
import { agentCopy, agentNotice } from "./agentCopy";
import type { Language } from "./language";
import type { Action, Chat, MessageHit, Snapshot } from "./workspaceApi";
import "./navigate.css";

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
  boundaries?: number[];
  messages: Snapshot["messages"];
  highlight?: MessageHit;
  busy: boolean;
  revision: number;
  act: (action: Extract<Action, { type: "recall" | "fork" }>) => void;
  quote: (text: string) => void;
};

export function History({ boundaries, language, clock, chat, messages, highlight, busy, revision, act, quote }: Props) {
  const t = workspaceCopy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [review, setReview] = useState<{ id: number; revision: number; latest: number; rewind: boolean; count: number }>();
  const [name, setName] = useState("");
  const agentName = (id: string) => providerNames[id as Provider] ?? id.split("@")[0];
  const disabled = busy || messages.some(message => message.status === "running");
  function preview(i: number, rewind: boolean) {
    setReview({ id: messages[i].id, latest: messages.at(-1)!.id, revision, rewind, count: messages.length - i - 1 });
    setName(Array.from(t.branch + " · " + chat.title).slice(0, 100).join(""));
    dialog.current?.showModal();
  }
  const end = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const own = messages.filter(message => !message.status).map(message => ({ id: message.id, text: message.body.slice(0, 120).trim() || message.attachments?.[0]?.name || t.you }));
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
    <div className="history-frame" ref={frame}>
    <div className="history">
      {!messages.length && <div className="empty">
        <h1>{chat.title}</h1>
      </div>}
      {messages.map((m, i) => <Fragment key={m.id}><article id={"message-" + m.id} className={m.status ? undefined : "mine"} aria-label={m.status ? agentCopy[language].agent : t.you} tabIndex={-1}>
        {m.plan && <small className="plan-tag">{planningCopy[language].plan} #{m.id}</small>}
        {m.attachments && <div className="sent-files">{m.attachments.map(file => <SentFile key={file.id} info={file} chat={chat.id} />)}</div>}
        {!m.body && m.attachments ? null : m.status && highlight?.id !== m.id
          ? <Reply body={m.body} steps={m.steps} turn={{ created: m.created, seconds: m.seconds, status: m.status }} live={m.status === "running"} language={language} />
          : <div className="message-body">{highlight?.id === m.id ? <>
            {m.body.slice(0, highlight.start)}
            <mark id="message-match" tabIndex={-1}>{highlight.matched}</mark>
            {m.body.slice(highlight.start + highlight.matched.length)}
          </> : m.body}</div>}
        {m.objective && <ObjectiveBlock text={m.objective} language={language} />}
        {m.status && !["complete", ...(m.steps?.length ? ["cancelled"] : [])].includes(m.status) && <small role="status">{agentNotice(language, m.status)}</small>}
        {m.steps?.some(step => step.status === "moved") && <Recovery language={language} chat={chat.id} reply={m.id} />}
        {m.checkpoint && m.status !== "running" && <Checkpoint chat={chat} message={m.id} language={language} state={m.checkpoint} />}
        <div className="history-actions">
          {!m.status && m.body && <CopyText language={language} text={m.body} kind="source" />}
          {!m.status && messages[i + 1]?.status && <>
            <button className="square" title={t.rewind} aria-label={t.rewind} disabled={disabled} onClick={() => preview(i, true)}><Icon name="edit" /></button>
            <button className="square" title={t.resend} aria-label={t.resend} disabled={disabled} onClick={() => act({ type: "recall", message: m.id, latest: messages.at(-1)!.id, rewind: false })}><Icon name="refresh" /></button>
          </>}
          {chat.project !== standalone && <button className="square" title={t.fork} aria-label={t.fork} disabled={disabled} onClick={() => preview(i, false)}><Icon name="branch" /></button>}
          <button className="square message-pin" aria-pressed={pins.has(m.id)}
            title={pins.has(m.id) ? t.unpinMessage : t.pinMessage}
            aria-label={pins.has(m.id) ? t.unpinMessage : t.pinMessage} onClick={() => toggle(m.id)}>
            <Icon name="pin" />
          </button>
          <time title={new Date(m.created * 1000).toLocaleString(language)} dateTime={new Date(m.created * 1000).toISOString()}>
            {new Date(m.created * 1000).toLocaleString(language, { timeStyle: "short", hour12: clock === "auto" ? undefined : clock === "12" })}
          </time>
          {m.model && <small className="truncate">{m.model}</small>}
        </div>
      </article>
        {boundaries?.includes(m.id) && <div className="session-boundary" role="separator">{m.profile && messages[i+2]?.profile && m.profile !== messages[i+2].profile
          ? agentName(m.profile) + " → " + agentName(messages[i+2].profile!)
          : language === "tr" ? "Yeni oturum" : "New session"}</div>}
      </Fragment>)}
      <div ref={end} />
      <dialog ref={dialog} className="history-review" aria-label={review?.rewind ? t.rewind : t.fork}>
        {review && <>
          <h2>{review.rewind ? t.rewind : t.fork}</h2>
          <blockquote>{messages.find(m => m.id === review.id)?.body.slice(0, 220)}</blockquote>
          <p>{review.rewind ? t.rewindHint : t.forkHint}</p>
          {review.rewind ? <strong>{t.later} · {review.count}</strong>
            : <input aria-label={t.title} maxLength={100} value={name} onChange={e => setName(e.target.value)} />}
          <footer className="row">
            <button onClick={() => dialog.current?.close()}>{t.cancel}</button>
            <button className="primary" disabled={disabled || revision !== review.revision || (!review.rewind && !name.trim())}
              onClick={() => {
                dialog.current?.close();
                act(review.rewind ? { type: "recall", message: review.id, latest: review.latest, rewind: true }
                  : { type: "fork", message: review.id, title: name });
              }}>{review.rewind ? t.rewindConfirm : t.fork}</button>
          </footer>
        </>}
      </dialog>
    </div>
    {own.length > 2 && <Jumps frame={frame} items={own} language={language} jump={jump} />}
    <Quote frame={frame} language={language} add={quote} />
    </div>
  </>;
}
