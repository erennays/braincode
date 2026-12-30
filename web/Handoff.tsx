import { Icon } from "./Icon";
import { Action, PanelBridge } from "./ActionMenu";
import { agentRequest, workspace } from "./workspaceApi";
import { useContext, useEffect, useRef, useState } from "react";
import { providerNames } from "./agents";
import type { Language } from "./language";
import type { AgentStatus, Provider, Snapshot } from "./workspaceApi";

const copy = {
  en: { review: "Review handoff", attached: "Handoff ready", remove: "Remove", cancel: "Cancel", use: "Include once",
    context: "Context", remaining: "tokens left",
    estimated: "Estimate based on the last model request", fresh: "New session", next: "Connect to review a handoff before sending.",
    reset: "Close the current agent session? Your draft, queue and history stay here. No message will be sent. The next session only receives prior messages if you include a handoff.",
    brief: "Short excerpt", full: "Recent history",
    hint: "Check the original task and recent messages for secrets. Add decisions, tests and remaining work. Only this text will accompany your next request. Previous attachments, local notes and tool activity are excluded." },
  tr: { review: "Handoff’u incele", attached: "Handoff hazır", remove: "Kaldır", cancel: "Vazgeç", use: "Bir kez ekle",
    context: "Context", remaining: "token kaldı",
    estimated: "Son model isteğine dayalı tahmin", fresh: "Yeni oturum", next: "Göndermeden önce handoff’u incelemek için bağlan.",
    reset: "Mevcut ajan oturumu kapatılsın mı? Taslağın, kuyruğun ve geçmişin korunacak. Mesaj gönderilmeyecek. Yeni oturuma önceki mesajlardan yalnızca handoff’a eklediklerin aktarılacak.",
    brief: "Kısa alıntı", full: "Yakın geçmiş",
    hint: "İlk görev ve son mesajlardaki özel bilgileri çıkar. Kararları, testleri ve kalan işleri ekleyebilirsin. Sonraki isteğine yalnızca bu metin eklenecek. Önceki ekler, yerel notlar ve araç işlemleri dahil edilmez." },
};

const limit = 12000;

export function sensitive(text: string) {
  return /bearer |-----begin |\b(?:sk-|ghp_|github_pat_|AKIA|xoxb-)/i.test(text) ||
    /(?:password|secret|api_key|apikey|token|authorization)[:=]/i.test(text.replace(/[\s"']/g, ""));
}

function safeExcerpt(text: string) {
  return sensitive(text) ? "[redacted]" : text;
}
function excerpt(text: string, first: boolean, max: number) {
  if (text.length <= max) return text;
  const part = first ? text.slice(0, max - 2).replace(/[\uD800-\uDBFF]$/, "") : text.slice(2 - max).replace(/^[\uDC00-\uDFFF]/, "");
  return first ? part + " …" : "… " + part;
}

export function handoffText(messages: Snapshot["messages"], brief = false) {
  // A sent prompt and its reply are inserted together. Standalone messages are private notes.
  const rows = messages.filter((m, i) => m.body.trim() && (m.status === "complete"
    || (m.status === null && messages[i + 1]?.status && messages[i + 1]?.status !== "contextOverflow")));
  const max = brief ? 800 : 3000;
  const task = rows.find(m => !m.status);
  const original = task ? "Original request\n" + excerpt(safeExcerpt(task.body), true, max) : "";
  const recent: string[] = [];
  let size = original.length;
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    if (row === task) continue;
    // A message that joined the reply lives in its steps.
    const joined = row.steps?.filter(step => step.kind === "message" && step.detail)
      .map(step => "User\n" + excerpt(safeExcerpt(step.detail!), false, max) + "\n\n").join("") ?? "";
    const part = joined + (row.status ? "Agent" : "User") + "\n" + excerpt(safeExcerpt(row.body), false, max);
    size += part.length + 2;
    if (size > limit) break;
    recent.push(part);
    if (brief && recent.length === 2) break;
  }
  return [original, ...recent.reverse()].filter(Boolean).join("\n\n");
}

export type Transfer = {
  profile?: string; provider: Provider; text: string;
  source: number; destination: number; revision: number;
  session: string; source_session: string | null; source_version: number;
};
export function Handoff({ state, messages, provider, language, value, change, disabled, session, fresh, restart }: {
  state: Snapshot; restart: () => void; session?: AgentStatus; fresh: () => void;
  messages: Snapshot["messages"]; provider: Provider; language: Language; value?: Transfer;
  change: (value?: Transfer) => void; disabled: boolean;
}) {
  const t = copy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const reset = useRef<HTMLDialogElement>(null);

  const [brief, shorten] = useState(false);
  const [custom, customize] = useState(false);
  const [text, edit] = useState("");
  const tr = language === "tr";
  const selection = { project: state.project, chat: state.chat };
  const [preview, setPreview] = useState<Transfer>();
  const [sourceRows, setRows] = useState<Snapshot["messages"]>([]);
  const [problem, setProblem] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const branches = state.chats.filter(c => c.branch_of === state.chat && c.project === state.project && !c.archived);
  const restartLabel = tr ? "Ajanı yeniden başlat" : "Restart agent";
  const stale = tr ? "Bağlantıyı ve geçmişi yenileyip handoff’u tekrar incele." : "Refresh the connection and history, then review again.";
  async function review(source: number, note?: string, attached?: Transfer) {
    if (!session?.session || !state.chat) return;
    setProblem(false);
    try {
      const local = source === state.chat;
      const snapshot = local ? state : await workspace({ type: "load" }, { ...selection, chat: source });
      if (snapshot.chat !== source || snapshot.revision !== state.revision) throw Error();
      const status = local ? session : await agentRequest(snapshot, { type: "status" });
      if (status.phase === "running" || status.phase === "connecting") throw Error();
      setPreview(attached ?? { source, destination: state.chat, revision: state.revision, session: session.session,
        source_session: status.session ?? null, source_version: status.selection_version, provider, text: "" });
      setRows(snapshot.messages);
      shorten(false);
      customize(note !== undefined || !!attached);
      edit(attached?.text ?? (note === undefined ? handoffText(snapshot.messages) : excerpt(safeExcerpt(note), true, limit)));
      dialog.current?.showModal();
    } catch { setProblem(true); }
  }
  const bridge = useContext(PanelBridge);
  const latest = useRef(review);
  latest.current = review;
  const ready = !disabled && !!session;
  const attached = !!value;
  useEffect(() => {
    bridge.register?.({ ready, attached, review: note => void latest.current(state.chat!, note) });
    return () => bridge.register?.();
  }, [ready, attached, bridge.register]);
  return <div className="handoff">
    {bridge.openBrain && <Action><button type="button" onClick={bridge.openBrain}><Icon name="brain" />{"Second Brain"}</button></Action>}
    <Action more><button type="button" disabled={disabled || !session || (!value && !messages.some(m => m.status))}
      onClick={() => void review(value?.source ?? state.chat!, undefined, value)}><Icon name="swap" />{value ? t.attached : t.review} · {providerNames[provider]}</button></Action>
    {branches.length > 0 && <Action more><select aria-label={tr ? "Fork’tan geri aktar" : "Return from branch"} value="" disabled={disabled || !session || !!value}
      onChange={e => void review(Number(e.target.value))}>
      <option value="" disabled>{tr ? "Fork’tan geri aktar" : "Return from branch"}</option>
      {branches.map(c => <option key={c.id} value={c.id} disabled={c.running}>{c.title}</option>)}
    </select></Action>}
    {problem && <small role="alert">{stale}</small>}
    {value && <Action more><button type="button" disabled={disabled} onClick={() => change()}>{t.remove}</button></Action>}
    <Action more>
      <button type="button" className="fresh-session" disabled={disabled || !session} onClick={() => { setRestarting(false); reset.current?.showModal(); }}><Icon name="add" />{t.fresh}</button>
      <button type="button" disabled={disabled || !session} onClick={() => { setRestarting(true); reset.current?.showModal(); }}><Icon name="refresh" />{restartLabel}</button>
      {!session && <small>{t.next}</small>}
    </Action>
      <dialog ref={reset} aria-label={restarting ? restartLabel : t.fresh}>
        <h2>{restarting ? restartLabel : t.fresh} · {providerNames[provider]}</h2>
        <p>{t.reset}</p>
        {restarting && <p>{tr ? "Aynı profil ve izinlerle hemen yeniden bağlanılır." : "Reconnect immediately with the same profile and permissions."}</p>}
        <footer className="row">
          <button type="button" onClick={() => reset.current?.close()}>{t.cancel}</button>
          <button type="button" className="primary" disabled={disabled} onClick={() => {
            reset.current?.close();
            change();
            if (restarting) restart(); else fresh();
          }}>{restarting ? restartLabel : t.fresh}</button>
        </footer>
      </dialog>

    <ReviewDialog dialog={dialog} language={language} provider={provider} text={text}
      edit={v => { customize(true); edit(v); }} clear={() => { setRows([]); edit(""); setPreview(undefined); }}
      disabled={disabled || !preview} accept={() => {
          if (!preview || preview.revision !== state.revision || preview.session !== session?.session) setProblem(true);
          else change({ ...preview, text });
      }} toggle={!custom && <button type="button" className="excerpt-length" onClick={() => {
        edit(handoffText(sourceRows, !brief));
        shorten(!brief);
      }}>{brief ? t.full : t.brief}</button>}>
      <p>{state.chats.find(c => c.id === preview?.source)?.title} → {state.chats.find(c => c.id === state.chat)?.title}</p>
    </ReviewDialog>
  </div>;
}


export function ContextUse({ session, language }: { session: AgentStatus; language: Language }) {
  const t = copy[language];
  const c = session.context;
  if (!c) return null;
  const estimate = session.provider === "codex";
  const title = [(c.size - c.used).toLocaleString(language) + " " + t.remaining, estimate ? t.estimated : ""].filter(Boolean).join(" · ");
  return <small className="context-window" title={title} aria-label={title}>
    {estimate && "≈"}{Math.round(100 * c.used / c.size)}%<meter max={c.size} value={c.used} aria-label={t.context} />
  </small>;
}


export function ReviewDialog({ dialog, language, provider, text, edit, clear, disabled, accept, children, toggle, label }: {
  dialog: React.RefObject<HTMLDialogElement | null>; language: Language; provider: Provider;
  text: string; edit: (text: string) => void; clear: () => void; disabled: boolean; accept: () => void;
  children?: React.ReactNode; toggle?: React.ReactNode; label?: string;
}) {
  const t = copy[language], tr = language === "tr";
  return (<dialog ref={dialog} aria-label={t.review} onClose={clear}>
      <h2>{t.review} · {providerNames[provider]}</h2>
      {children}
      <p>{t.hint}</p>
      <small>{tr ? "Kısa alıntı yerel olarak hazırlanır. Ajanın belleğini sıkıştırmaz." : "Short excerpts are local. They do not compact agent memory."}</small>
      {sensitive(text) && <p role="alert">{tr ? "Gizli bilgileri kaldır." : "Remove sensitive information."}</p>}
      {toggle}
      <textarea aria-label={t.review} value={text} maxLength={limit} onChange={e => edit(e.target.value)} />
      <footer className="row"><small>{text.length} / {limit}</small>
        <button type="button" onClick={() => dialog.current?.close()}>{t.cancel}</button>
        <button type="button" className="primary" disabled={disabled || !text.trim() || sensitive(text)} onClick={() => {
          accept();
          dialog.current?.close();
        }}>{label ?? t.use}</button>
      </footer>
    </dialog>);
}
