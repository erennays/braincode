import { useRef, useState } from "react";
import { providerNames } from "./agents";
import type { Language } from "./language";
import type { Provider, Snapshot } from "./workspaceApi";

const copy = {
  en: { review: "Review handoff", attached: "Handoff ready", remove: "Remove", cancel: "Cancel", use: "Include once",
    hint: "Check the original task and recent messages for secrets. Add decisions, tests and remaining work. Only this text will accompany your next request. Previous attachments, local notes and tool activity are excluded." },
  tr: { review: "Görev devrini incele", attached: "Devir hazır", remove: "Kaldır", cancel: "Vazgeç", use: "Bir kez ekle",
    hint: "İlk görev ve son mesajlardaki özel bilgileri çıkar. Kararları, testleri ve kalan işleri ekleyebilirsin. Sonraki isteğine yalnızca bu metin eklenecek. Önceki ekler, yerel notlar ve araç işlemleri dahil edilmez." },
};

const limit = 12000;
function excerpt(text: string, first: boolean) {
  if (text.length <= 3000) return text;
  const part = first ? text.slice(0, 2998).replace(/[\uD800-\uDBFF]$/, "") : text.slice(-2998).replace(/^[\uDC00-\uDFFF]/, "");
  return first ? part + " …" : "… " + part;
}

export function handoffText(messages: Snapshot["messages"]) {
  // A sent prompt and its reply are inserted together. Standalone messages are private notes.
  const rows = messages.filter((m, i) => m.body.trim() && (m.status === "complete"
    || (m.status === null && messages[i + 1]?.status)));
  const task = rows.find(m => !m.status);
  const original = task ? "Original request\n" + excerpt(task.body, true) : "";
  const recent: string[] = [];
  let size = original.length;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row === task) continue;
    const part = (row.status ? "Agent" : "User") + "\n" + excerpt(row.body, false);
    size += part.length + 2;
    if (size > limit) break;
    recent.push(part);
  }
  return [original, ...recent.reverse()].filter(Boolean).join("\n\n");
}

export type Transfer = { provider: Provider; text: string };
export function Handoff({ messages, provider, language, value, change, disabled }: {
  messages: Snapshot["messages"]; provider: Provider; language: Language; value?: Transfer;
  change: (value?: Transfer) => void; disabled: boolean;
}) {
  const t = copy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, edit] = useState("");
  return <div className="handoff">
    <button type="button" disabled={disabled} onClick={() => {
      edit(value?.text ?? handoffText(messages));
      dialog.current?.showModal();
    }}>{value ? t.attached : t.review} · {providerNames[provider]}</button>
    {value && <button type="button" disabled={disabled} onClick={() => change()}>{t.remove}</button>}
    <dialog ref={dialog} aria-label={t.review}>
      <h2>{t.review} · {providerNames[provider]}</h2>
      <p>{t.hint}</p>
      <textarea aria-label={t.review} value={text} maxLength={limit} onChange={e => edit(e.target.value)} />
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
