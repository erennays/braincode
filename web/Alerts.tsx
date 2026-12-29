import { useEffect, useState } from "react";
import { labels, type Activity } from "./ChatActivity";
import { Icon } from "./Icon";
import type { Language } from "./language";
import type { Chat } from "./workspaceApi";

const waits = ["approval", "question"];
const loud = [...waits, "finished", "failed", "due"];

/** Conversations whose state became worth a look since the last check. */
export function fresh(before: Activity, now: Activity) {
  return Object.keys(now).map(Number).filter(id => loud.includes(now[id].status)
    && (before[id]?.status !== now[id].status || before[id].message !== now[id].message));
}

/** Tells about other conversations while the app is open. The open ones never get here with news of their own. */
export function Alerts({ activity, chats, open, language, select }: {
  activity: Activity | undefined; chats: Chat[]; open: number[]; language: Language; select: (project: number, chat: number) => void;
}) {
  const [known, remember] = useState(activity);
  const [shown, show] = useState<{ id: number; status: keyof typeof labels }[]>([]);
  if (activity && activity !== known) {
    remember(activity);
    // The first answer describes the past.
    if (known) {
      const news = fresh(known, activity);
      show([...news.map(id => ({ id, status: activity[id].status })), ...shown.filter(item => !news.includes(item.id))].slice(0, 3));
    }
  }
  const items = shown.filter(item => activity?.[item.id]?.status === item.status && !open.includes(item.id))
    .flatMap(item => { const chat = chats.find(c => c.id === item.id && !c.parent); return chat ? [{ ...item, chat }] : []; });
  const drop = (id: number) => show(rows => rows.filter(row => row.id !== id));
  return <div className="alerts" role="status">
    {items.map(({ id, status, chat }) => <Alert key={id + status} stay={waits.includes(status)} done={() => drop(id)}>
      <button type="button" data-status={status} onClick={() => { drop(id); select(chat.project, id); }}>
        <Icon name={labels[status].icon} /><span><b>{labels[status][language]}</b><span className="truncate">{chat.title}</span></span></button>
      <button type="button" className="square" aria-label={language === "tr" ? "Bildirimi kapat" : "Dismiss"} onClick={() => drop(id)}><Icon name="close" /></button>
    </Alert>)}
  </div>;
}

function Alert({ stay, done, children }: { stay: boolean; done: () => void; children: React.ReactNode }) {
  const [held, hold] = useState(false);
  useEffect(() => {
    if (stay || held) return;
    const timer = setTimeout(done, 8000);
    return () => clearTimeout(timer);
  }, [stay, held]);
  return <div className="alert" onPointerEnter={() => hold(true)} onPointerLeave={() => hold(false)} onFocus={() => hold(true)} onBlur={() => hold(false)}>{children}</div>;
}
