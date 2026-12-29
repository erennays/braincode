import { useState } from "react";
import type { Language } from "./language";
import { post } from "./workspaceApi";

const copy = {
  en: {
    busy: "Wait for running agents to finish.", occupied: "The original name is occupied. Nothing was replaced.",
    stale: "This item is no longer available.", backError: "Could not put the item back. Another item may be in its place.",
    recover: "Review moved items", restored: "Put back in Brain", back: "Put back", close: "Close",
  },
  tr: {
    busy: "Çalışan ajanların bitmesini bekle.", occupied: "Özgün ad dolu. Var olan öğe korunuyor.",
    stale: "Bu öğe artık kullanılamıyor.", backError: "Geri konamadı. Yerinde başka bir öğe olabilir.",
    recover: "Taşınanları incele", restored: "İkinci Beyin’e geri kondu", back: "Geri koy", close: "Kapat",
  },
};
export type Moved = { id: number; path: string; target: string; project: number | null; chat: number | null; reply: number | null; forwarded: boolean };

export function restoreError(language: Language, cause: unknown) {
  const t = copy[language];
  return cause instanceof Error && cause.message === "running" ? t.busy
    : cause instanceof Error && cause.message === "duplicate" ? t.occupied
    : cause instanceof Error && cause.message === "stale" ? t.stale : t.backError;
}

export function Recovery({ language, chat, reply }: { language: Language; chat: number; reply: number }) {
  const t = copy[language];
  const [items, show] = useState<Moved[]>();
  const [vault, setVault] = useState<string | null>();
  const [message, report] = useState("");
  const [busy, wait] = useState(false);
  async function load(item?: Moved) {
    wait(true);
    try {
      const result = await post<{ vault?: string | null; moved?: Moved[] }>("brain", item ? { action: "restore", vault, id: item.id, owner: chat, reply } : { action: "status" });
      if (!item) setVault(result.vault);
      const rows = result.moved?.filter(m => m.chat === chat && m.reply === reply) ?? [];
      show(rows);
      report(item ? t.restored : rows.length ? "" : t.stale);
    } catch (error) { report(restoreError(language, error)); }
    finally { wait(false); }
  }
  return <div className="brain-moved">
    <button type="button" disabled={busy} onClick={() => items ? show(undefined) : void load()}>{items ? t.close : t.recover}</button>
    {items?.map(m => <div className="row" key={m.id}><span>{m.path} · {m.target}</span>
      <button type="button" disabled={busy} onClick={() => void load(m)}>{t.back}</button></div>)}
    <small role="status">{message}</small>
  </div>;
}
