import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { agentCopy } from "./agentCopy";
import type { Language } from "./language";
import { Questions } from "./Questions";
import { ApprovalCard } from "./Steps";
import { post, type Access, type Approval, type QuestionForm } from "./workspaceApi";

export type Control = {
  session: string; phase: "connecting" | "ready" | "running"; stopping: boolean;
  access: Access; approval: Approval | null; question: QuestionForm | null;
} | { phase: "offline" };

const copy = {
  en: {
    message: "Message", send: "Send", sending: "Sending…", queued: "Queued", stop: "Stop", stopping: "Stopping…",
    reconnect: "Reconnect agent", connecting: "Connecting…", queue: "Add to queue",
    stale: "This request changed or ended. Check the latest state.",
    computer: "Check the agent and folder on the computer before continuing.",
    lost: "The agent connection failed. Reconnect, or check the agent on the computer.",
    quota: "Agent usage limit reached.", invalid: "Check your message or answers and try again.",
    failed: "Could not confirm the result. Check the connection and retry.",
    long: "Shorten the message to 120,000 characters.", storage: "Storage is unavailable. This draft will be lost on refresh.",
    duplicate: "This message ID was already used. Check the conversation before sending again.",
    forbidden: "Action blocked. Check access on the computer.",
  },
  tr: {
    message: "Mesaj", send: "Gönder", sending: "Gönderiliyor…", queued: "Sıraya alındı", stop: "Durdur", stopping: "Durduruluyor…",
    reconnect: "Ajana yeniden bağlan", connecting: "Bağlanıyor…", queue: "Sıraya ekle",
    stale: "İstek değişti veya sona erdi. Son durumu kontrol et.",
    computer: "Devam etmek için bilgisayarda ajanı ve klasörü kontrol et.",
    lost: "Ajan bağlantısı kurulamadı veya koptu. Yeniden bağlan ya da bilgisayarda ajanı kontrol et.",
    quota: "Ajanın kullanım sınırına ulaşıldı.", invalid: "Mesajını veya yanıtlarını kontrol edip tekrar dene.",
    failed: "Sonuç doğrulanamadı. Bağlantıyı kontrol edip tekrar dene.",
    long: "Mesajı 120.000 karaktere kısalt.", storage: "Depolama kullanılamıyor. Sayfayı yenilersen taslak kaybolacak.",
    duplicate: "Bu mesaj kimliği kullanıldı. Tekrar göndermeden önce sohbeti kontrol et.",
    forbidden: "İşlem engellendi. Bilgisayarda erişimi kontrol et.",
  },
};

function Review({ approval, language, busy, decide }: {
  approval: Approval; language: Language; busy: boolean; decide: (id: number, allow: boolean) => void;
}) {
  const [armed, arm] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => arm(true), 800);
    return () => clearTimeout(timer);
  }, []);
  return <ApprovalCard approvals={[approval]} language={language} busy={busy || !armed} decide={decide} />;
}

function load(key: string) {
  try {
    const draft = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof draft?.body === "string" && typeof draft.nonce === "string") {
      return { body: String(draft.body), nonce: String(draft.nonce) };
    }
  } catch { /* Storage can be disabled. */ }
  return { body: "", nonce: "" };
}

export function PhoneControls({ language, device, project, chat, control: state, refresh }: {
  language: Language; device: string; project: number; chat: number; control?: Control; refresh: () => void;
}) {
  const t = copy[language];
  const control = state?.phase === "offline" ? undefined : state;
  const key = "braincode.reader.draft." + project + "." + chat;
  const [draft, setDraft] = useState(() => load(key));
  const [volatile, warn] = useState(false);
  const [pending, setPending] = useState("");
  const [notice, notify] = useState("");
  const [failure, fail] = useState("");
  const active = useRef(false);
  const locked = useRef(false);
  const running = control?.phase === "running";
  const connecting = control?.phase === "connecting";
  const busy = !!pending || !!control?.stopping;
  const session = control?.session;
  const question = control?.question;
  const tooLong = draft.body.length > 120000 && Array.from(draft.body).length > 120000;
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  function edit(body: string) {
    const next = { body, nonce: crypto.randomUUID() };
    setDraft(next);
    notify("");
    fail("");
    try {
      if (body) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      warn(false);
    } catch { warn(true); }
  }

  async function act(type: string, fields = {}) {
    if (locked.current || busy) return;
    locked.current = true;
    setPending(type);
    notify("");
    fail("");
    try {
      const result = await post<{ queued: boolean }>("device/" + device, {
        type: "control", project, chat, action: { type, session, ...fields },
      });
      if (type === "send") {
        if (active.current) setDraft({ body: "", nonce: "" });
        if (load(key).nonce === draft.nonce) localStorage.removeItem(key);
        if (result.queued) notify(t.queued);
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      if (reason === "stale" || reason === "running") fail(t.stale);
      else if (reason === "billingRequired") fail(agentCopy[language].billingRequired);
      else if (reason === "quota" || reason === "invalid" || reason === "duplicate" || reason === "forbidden") fail(t[reason]);
      else if (["profileUnavailable", "modelRequired", "modelUnavailable", "folder", "agent"].includes(reason)) fail(t.computer);
      else fail(t.failed);
    } finally {
      locked.current = false;
      setPending("");
      if (active.current) refresh();
    }
  }

  return <div className="phone-controls">
    {control?.approval && <Review key={session + ":" + control.approval.id} approval={control.approval}
      busy={busy} language={language} decide={(id, allow) => act("decide", { id, allow })} />}
    {question && <Questions key={question.id} form={question} language={language}
      busy={busy} attachments={false} send={answers => act("answer", { id: question.id, answers })} />}
    <textarea rows={3} value={draft.body} placeholder={t.message} aria-label={t.message}
      readOnly={pending === "send"} onChange={event => edit(event.target.value)} />
    {volatile && <small role="alert">{t.storage}</small>}
    {tooLong && <small role="alert">{t.long}</small>}
    <div className="row">
      {control && <small>{connecting ? t.connecting : agentCopy[language].levels[control.access]}</small>}
      {(running || connecting) && <button className="secondary" disabled={busy} onClick={() => act("stop")}>
        {control?.stopping ? t.stopping : t.stop}
      </button>}
      {!control ? <button className="primary" disabled={busy} onClick={() => act("reconnect")}>{t.reconnect}</button>
        : !connecting && <button className="primary" disabled={busy || !draft.body.trim() || tooLong}
          onClick={() => act("send", draft)}>{pending === "send" ? t.sending : running ? t.queue : t.send}</button>}
    </div>
    {state?.phase === "offline" && !failure && !busy && <p role="alert">{t.lost}</p>}
    {notice && <p role="status">{notice}</p>}
    {failure && <p role="alert">{failure}</p>}
  </div>;
}
