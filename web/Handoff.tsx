import { Brain } from "./Brain";
import { useRef, useState } from "react";
import { providerNames } from "./agents";
import type { Language } from "./language";
import type { AgentStatus, Provider, Selection, Snapshot } from "./workspaceApi";

const copy = {
  en: { review: "Review handoff", attached: "Handoff ready", remove: "Remove", cancel: "Cancel", use: "Include once",
    context: "Context", unavailable: "Capacity unavailable", remaining: "tokens left", turns: "Session turns",
    estimated: "Estimate based on the last model request", fresh: "New session", next: "Next request starts a new session",
    reset: "Close the current agent session? Your draft, queue and history stay here. No message will be sent. The next session only receives prior messages if you include a handoff.",
    brief: "Short excerpt", full: "Recent history",
    hint: "Check the original task and recent messages for secrets. Add decisions, tests and remaining work. Only this text will accompany your next request. Previous attachments, local notes and tool activity are excluded." },
  tr: { review: "Görev devrini incele", attached: "Devir hazır", remove: "Kaldır", cancel: "Vazgeç", use: "Bir kez ekle",
    context: "Bağlam", unavailable: "Kapasite bilinmiyor", remaining: "token kaldı", turns: "Oturumdaki istekler",
    estimated: "Son model isteğine dayalı tahmin", fresh: "Yeni oturum", next: "Sonraki istek yeni bir oturum başlatacak",
    reset: "Mevcut ajan oturumu kapatılsın mı? Taslağın, kuyruğun ve geçmişin korunacak. Mesaj gönderilmeyecek. Yeni oturuma önceki mesajlardan yalnızca görev devrine eklediklerin aktarılacak.",
    brief: "Kısa alıntı", full: "Yakın geçmiş",
    hint: "İlk görev ve son mesajlardaki özel bilgileri çıkar. Kararları, testleri ve kalan işleri ekleyebilirsin. Sonraki isteğine yalnızca bu metin eklenecek. Önceki ekler, yerel notlar ve araç işlemleri dahil edilmez." },
};

const limit = 12000;
function excerpt(text: string, first: boolean, max: number) {
  if (text.length <= max) return text;
  const part = first ? text.slice(0, max - 2).replace(/[\uD800-\uDBFF]$/, "") : text.slice(2 - max).replace(/^[\uDC00-\uDFFF]/, "");
  return first ? part + " …" : "… " + part;
}

export function handoffText(messages: Snapshot["messages"], brief = false) {
  // A sent prompt and its reply are inserted together. Standalone messages are private notes.
  const rows = messages.filter((m, i) => m.body.trim() && (m.status === "complete"
    || (m.status === null && messages[i + 1]?.status)));
  const max = brief ? 800 : 3000;
  const task = rows.find(m => !m.status);
  const original = task ? "Original request\n" + excerpt(task.body, true, max) : "";
  const recent: string[] = [];
  let size = original.length;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row === task) continue;
    const part = (row.status ? "Agent" : "User") + "\n" + excerpt(row.body, false, max);
    size += part.length + 2;
    if (size > limit) break;
    recent.push(part);
    if (brief && recent.length === 2) break;
  }
  return [original, ...recent.reverse()].filter(Boolean).join("\n\n");
}

export type Transfer = { profile?: string; provider: Provider; text: string };
export function Handoff({ selection, project, messages, provider, language, value, change, disabled, session, fresh }: {
  selection: Selection; project?: string; session?: AgentStatus; fresh: () => void;
  messages: Snapshot["messages"]; provider: Provider; language: Language; value?: Transfer;
  change: (value?: Transfer) => void; disabled: boolean;
}) {
  const t = copy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const reset = useRef<HTMLDialogElement>(null);
  const capacity = session?.context;
  const [brief, shorten] = useState(false);
  const [custom, customize] = useState(false);
  const [text, edit] = useState("");
  return <div className="handoff">
    <Brain selection={selection} project={project} language={language} disabled={disabled} attached={!!value} review={note => {
      customize(true);
      edit(excerpt(note, true, limit));
      dialog.current?.showModal();
    }} />
    {(value || messages.some(m => m.status)) && <button type="button" disabled={disabled} onClick={() => {
      shorten(false);
      customize(!!value);
      edit(value?.text ?? handoffText(messages));
      dialog.current?.showModal();
    }}>{value ? t.attached : t.review} · {providerNames[provider]}</button>}
    {value && <button type="button" disabled={disabled} onClick={() => change()}>{t.remove}</button>}
    {session ? <>
      <small className="context-window" title={provider === "codex" ? t.estimated : undefined}>
        {t.turns} · {session.turns} · {capacity ? <>
          {t.context} {provider === "codex" && "≈"}{Math.round(100 * capacity.used / capacity.size)}%
          <meter max={capacity.size} value={capacity.used} aria-label={t.context} />
          {(capacity.size - capacity.used).toLocaleString(language)} {t.remaining}
        </> : t.unavailable}
      </small>
      <button type="button" className="fresh-session" disabled={disabled} onClick={() => reset.current?.showModal()}>{t.fresh}</button>
      <dialog ref={reset} aria-label={t.fresh}>
        <h2>{t.fresh} · {providerNames[provider]}</h2>
        <p>{t.reset}</p>
        <footer className="row">
          <button type="button" onClick={() => reset.current?.close()}>{t.cancel}</button>
          <button type="button" className="primary" disabled={disabled} onClick={() => {
            reset.current?.close();
            fresh();
          }}>{t.fresh}</button>
        </footer>
      </dialog>
    </> : <small className="context-window">{t.next}</small>}
    <dialog ref={dialog} aria-label={t.review}>
      <h2>{t.review} · {providerNames[provider]}</h2>
      <p>{t.hint}</p>
      {!custom && <button type="button" className="excerpt-length" onClick={() => {
        edit(handoffText(messages, !brief));
        shorten(!brief);
      }}>{brief ? t.full : t.brief}</button>}
      <textarea aria-label={t.review} value={text} maxLength={limit} onChange={e => { customize(true); edit(e.target.value); }} />
      <footer className="row"><small>{text.length} / {limit}</small>
        <button type="button" onClick={() => dialog.current?.close()}>{t.cancel}</button>
        <button type="button" className="primary" disabled={disabled || !text.trim()} onClick={() => {
          change({ provider, text });
          dialog.current?.close();
        }}>{t.use}</button>
      </footer>
    </dialog>
  </div>;
}
