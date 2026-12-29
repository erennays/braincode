import { ObjectiveBlock } from "./Objective";
import { quota, useQuotaTime } from "./quota";
import { profileKey } from "./Profiles";
import { useState } from "react";
import type { Language } from "./language";
import type { AgentAction, AgentStatus } from "./workspaceApi";

import { agentCopy } from "./agentCopy";
import { Icon } from "./Icon";
import { planningCopy } from "./Planning";

export const queueCopy = {
  en: {
    add: "Queue message", title: "Queued", paused: "Paused", resume: "Resume queue", edit: "Edit", first: "Move to front",
    remove: "Remove", cancel: "Cancel", save: "Save changes", reconnect: "Connect the same agent with the same permissions to resume.",
    saving: "Saving draft…", failed: "Draft not saved. Retry", stale: "Draft changed or unavailable. Reload saved draft",
  },
  tr: {
    add: "Sıraya ekle", title: "Sırada", paused: "Duraklatıldı", resume: "Sırayı sürdür", edit: "Düzenle", first: "Başa al",
    remove: "Kaldır", cancel: "Vazgeç", save: "Değişiklikleri kaydet", reconnect: "Sürdürmek için aynı ajana aynı izinlerle bağlan.",
    saving: "Taslak kaydediliyor…", failed: "Taslak kaydedilemedi. Tekrar dene", stale: "Taslak değişti veya okunamadı. Kayıtlı taslağı yeniden yükle",
  },
};

export function Followups({ agent, language, busy, request, resume }: {
  agent: AgentStatus; language: Language; busy: boolean;
  request: (action: AgentAction) => void; resume: () => void;
}) {
  const t = queueCopy[language];
  const [editing, setEditing] = useState<{ id: number; body: string }>();
  const [head] = agent.queue;
  const now = useQuotaTime(agent.limits);
  const source = agent.profiles?.find(p => profileKey(p) === head.profile)?.quota;
  const blocked = quota(agent.limits,head.provider,head.model,now,source);
  const running = agent.phase === "running" && agent.profile === head.profile;
  const change = (id: number, operation: "remove" | "first" | "edit", body?: string) =>
    request({ type: "changeQueue", id, operation, body });
  return <section className="followups" aria-label={t.title}>
    <div><b>{running ? t.title : t.paused} · {agent.queue.length}</b>
      <span className="truncate">{agent.profiles?.find(p => profileKey(p) === head.profile)?.name ?? (language === "tr" ? "Profil kullanılamıyor" : "Profile unavailable")}{head.model && " · " + head.model} · {agentCopy[language].levels[head.access]}{head.plan && " · " + planningCopy[language].plan}</span>
      {!running && <button type="button" disabled={busy || blocked.reached || agent.phase === "connecting"} onClick={resume}>{t.resume}</button>}
    </div>
    {blocked.reached && <small>{language === "tr" ? "Kota doldu. Yenilenince elle sürdür." : "Limit reached. Resume manually after reset."}
      {blocked.resets && " · " + new Date(blocked.resets*1000).toLocaleString(language)}</small>}
    {agent.queue.map((entry, index) => editing?.id === entry.id
      ? <div key={entry.id} className="queue-edit">
        <textarea value={editing.body} aria-label={t.edit} maxLength={120000} onChange={e => setEditing({ ...editing, body: e.target.value })} />
        <button type="button" onClick={() => setEditing(undefined)}>{t.cancel}</button>
        <button type="button" disabled={busy || (!editing.body.trim() && !entry.files)}
          onClick={() => { change(entry.id, "edit", editing.body); setEditing(undefined); }}>{t.save}</button>
      </div>
      : <div key={entry.id}>
        <span className="truncate" title={entry.body}>{entry.body || "…"}</span>
        {entry.objective && <details><summary>{language === "tr" ? "Hedef" : "Objective"}</summary>
          <ObjectiveBlock text={entry.objective} language={language} /></details>}
        {entry.files > 0 && <small><Icon name="clip" />{entry.files}</small>}
        {index > 0 && <button type="button" disabled={busy} title={t.first} aria-label={t.first}
          onClick={() => change(entry.id, "first")}><Icon name="up" /></button>}
        <button type="button" disabled={busy} title={t.edit} aria-label={t.edit}
          onClick={() => setEditing({ id: entry.id, body: entry.body })}><Icon name="edit" /></button>
        <button type="button" disabled={busy} title={t.remove} aria-label={t.remove}
          onClick={() => change(entry.id, "remove")}><Icon name="close" /></button>
      </div>)}
  </section>;
}
