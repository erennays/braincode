import { useState } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { workspaceCopy } from "./workspaceCopy";

const copy = {
  en: { hour: "In one hour", evening: "This evening", tomorrow: "Tomorrow morning", week: "Next Monday", custom: "Another time",
    hint: "It returns earlier when a new message arrives." },
  tr: { hour: "Bir saat sonra", evening: "Bu akşam", tomorrow: "Yarın sabah", week: "Pazartesi sabahı", custom: "Başka bir zaman",
    hint: "Yeni mesaj gelirse daha erken geri döner." },
};

export function snoozeTimes(now: Date) {
  const at = (days: number, hour: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour);
  const evening = at(0, 18);
  return [
    { id: "hour" as const, time: new Date(now.getTime() + 3600_000) },
    // The evening is not a useful choice when it is less than an hour and a half away.
    ...(evening.getTime() - now.getTime() > 5400_000 ? [{ id: "evening" as const, time: evening }] : []),
    { id: "tomorrow" as const, time: at(1, 9) },
    { id: "week" as const, time: at((8 - now.getDay()) % 7 || 7, 9) },
  ];
}

export const whenText = (time: Date, language: Language) =>
  time.toLocaleString(language, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

export function Snooze({ language, choose }: { language: Language; choose: (until: number) => void }) {
  const t = copy[language];
  const [now] = useState(() => new Date());
  const [custom, setCustom] = useState("");
  const time = new Date(custom);
  return <div className="snooze">
    {snoozeTimes(now).map(choice => <button key={choice.id} type="button" onClick={() => choose(Math.floor(choice.time.getTime() / 1000))}>
      <Icon name="clock" /><span>{t[choice.id]}</span><small>{whenText(choice.time, language)}</small></button>)}
    <form className="row" onSubmit={event => { event.preventDefault(); if (time > new Date()) choose(Math.floor(time.getTime() / 1000)); }}>
      <input type="datetime-local" required aria-label={t.custom} title={t.custom} value={custom} onChange={e => setCustom(e.target.value)} />
      <button className="secondary" disabled={!(time > now)}>{workspaceCopy[language].snooze}</button>
    </form>
    <small>{t.hint}</small>
  </div>;
}
