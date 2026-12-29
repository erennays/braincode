import { useAppearance } from "./Appearance";
import { PhoneControls, type Control } from "./PhoneControls";
import { Reply } from "./Reply";
import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { post } from "./workspaceApi";
import "./pairing.css";

const InvitationCode = lazy(() => import("./InvitationCode"));

const copy = {
  en: {
    risk: "Anyone holding this phone can direct the agent and approve commands on this computer.",
    managing: "Can manage", openPhone: "Open to phone", closePhone: "Close phone access", open: "Phone access is open", closed: "Phone access is closed",
    needInvite: "To get a QR code, enter a device name and create an invitation. Each code is shown once.",
    retry: "Retry", qr: "Scan to open this invitation, or use the link below.",
    awake: "Keep this computer awake and BrainCode open. Run Tailscale on both devices.",
    notInstalled: "Install Tailscale on this computer.", notRunning: "Start Tailscale and sign in.",
    noCertificates: "Enable HTTPS certificates for your Tailscale network.",
    portBusy: "Tailscale ports 8443–8445 are in use.", notPermitted: "This user cannot configure Tailscale Serve.",
    unexpectedExit: "Tailscale Serve stopped unexpectedly. Check Tailscale and retry.",
    paste: "Invitation link or code", badLink: "Paste a valid invitation from this host.",
    copyInvitation: "Copy invitation", homeHint: "Copy the invitation, add BrainCode to your home screen, then open it there and paste before pairing.",
    offline: "Disconnected · Reconnecting…", working: "Working", approval: "Waiting for approval", question: "Waiting for an answer",
    finished: "Finished", stopped: "Stopped", replyFailed: "Reply failed",
    devices: "Device pairing", local: "Local test only. Open the invitation in another browser on this computer.",
    scope: "Sessions expire after 30 days of inactivity.",
    read: "Read active projects, conversations and their messages", readOnly: "Read only", status: "Connection status only",
    projects: "Projects", chats: "Conversations", back: "Back", emptyList: "Nothing here yet.",
    you: "You", agent: "Agent", older: "Older messages", newer: "Newer messages", unavailable: "This item is no longer available.",
    name: "Device name", create: "Create invitation", link: "Single-use link · 10 minutes",
    copy: "Copy link", copied: "Copied", select: "Select the link and copy it manually.",
    refresh: "Refresh", close: "Close", pending: "Invitation expires", active: "Last active",
    cancel: "Cancel invitation", revoke: "Revoke access", empty: "No invitations or paired devices.",
    connect: "Pair this browser", connected: "Browser paired", disconnect: "Disconnect",
    ended: "This session has ended.", invalid: "This invitation or session is unavailable. Request a new link on the host.",
    failed: "Could not reach the host. Check the connection and retry.", loading: "Checking connection…",
  },
  tr: {
    risk: "Telefonu elinde tutan kişi ajanı yönlendirebilir ve bu bilgisayarda komutların çalıştırılmasını onaylayabilir.",
    managing: "Yönetebilir", openPhone: "Telefona aç", closePhone: "Telefon erişimini kapat", open: "Telefon erişimi açık", closed: "Telefon erişimi kapalı",
    needInvite: "QR kod için cihaz adını yazıp davet oluştur. Her kod yalnızca bir kez gösterilir.",
    retry: "Tekrar dene", qr: "Daveti açmak için kodu tara veya aşağıdaki bağlantıyı kullan.",
    awake: "Bilgisayar uyanık, BrainCode açık kalsın. İki cihazda da Tailscale çalışsın.",
    notInstalled: "Bu bilgisayara Tailscale kur.", notRunning: "Tailscale’i başlat ve oturum aç.",
    noCertificates: "Tailscale ağında HTTPS sertifikalarını etkinleştir.",
    portBusy: "Tailscale’de 8443–8445 bağlantı noktaları kullanımda.", notPermitted: "Bu kullanıcının Tailscale Serve ayarlarını değiştirme yetkisi yok.",
    unexpectedExit: "Tailscale Serve beklenmedik şekilde durdu. Tailscale’i kontrol edip tekrar dene.",
    paste: "Davet bağlantısı veya kodu", badLink: "Bu sunucuya ait geçerli bir davet yapıştır.",
    copyInvitation: "Daveti kopyala", homeHint: "Daveti kopyala, BrainCode’u ana ekrana ekle. Sonra oradan açıp eşleştirmeden önce daveti yapıştır.",
    offline: "Bağlantı kesildi · Yeniden bağlanılıyor…", working: "Çalışıyor", approval: "Onay bekliyor", question: "Yanıt bekliyor",
    finished: "Tamamlandı", stopped: "Durduruldu", replyFailed: "Yanıt başarısız",
    devices: "Cihaz eşleştirme", local: "Yalnızca yerel deneme. Daveti bu bilgisayarda başka bir tarayıcıda aç.",
    scope: "Oturumlar 30 gün kullanılmazsa sona erer.",
    read: "Aktif projeleri, sohbetleri ve mesajları okuyabilsin", readOnly: "Salt okunur", status: "Yalnızca bağlantı durumu",
    projects: "Projeler", chats: "Sohbetler", back: "Geri", emptyList: "Henüz kayıt yok.",
    you: "Sen", agent: "Ajan", older: "Önceki mesajlar", newer: "Sonraki mesajlar", unavailable: "Bu öğeye artık erişilemiyor.",
    name: "Cihaz adı", create: "Davet oluştur", link: "Tek kullanımlık bağlantı · 10 dakika",
    copy: "Bağlantıyı kopyala", copied: "Kopyalandı", select: "Bağlantıyı seçip elle kopyala.",
    refresh: "Yenile", close: "Kapat", pending: "Davetin son geçerlilik zamanı", active: "Son etkinlik",
    cancel: "Daveti iptal et", revoke: "Erişimi kaldır", empty: "Bekleyen davet veya eşleşmiş cihaz yok.",
    connect: "Bu tarayıcıyı eşleştir", connected: "Tarayıcı eşleşti", disconnect: "Bağlantıyı kes",
    ended: "Oturum sona erdi.", invalid: "Davet veya oturum geçersiz. Sunucudan yeni bağlantı al.",
    failed: "Sunucuya ulaşılamadı. Bağlantıyı kontrol edip tekrar dene.", loading: "Bağlantı kontrol ediliyor…",
  },
};

type Phone = {
  enabled: boolean; address: string | null;
  error: "notInstalled" | "notRunning" | "noCertificates" | "portBusy" | "notPermitted" | "unexpectedExit" | null;
};
type Grant = { id: string; name: string; pending: boolean; readable: boolean; manageable: boolean; updated: number; expires: number };
type Inventory = { port: number; grants: Grant[]; invitation: string | null };
type Action = { type: "list" } | { type: "invite"; name: string; readable: boolean }
  | { type: "manage"; id: string; enabled: boolean } | { type: "revoke"; id: string };

export function Devices({ language }: { language: Language }) {
  const t = copy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [grants, list] = useState<Grant[]>([]);
  const [invited, invite] = useState<{ id: string; path: string }>();
  const shown = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  const [readable, setReadable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  const [message, notify] = useState("");
  const sequence = useRef(0);
  const [port, setPort] = useState(0);
  const [phone, setPhone] = useState<Phone>();
  const link = invited && phone && grants.some(grant => grant.id === invited.id && grant.pending)
    ? (phone.address ?? "http://127.0.0.1:" + port) + invited.path : "";
  const status = (type: "status" | "open" | "close") => post<Phone>("phone", { type }, undefined, 20000);

  useEffect(() => {
    if (!phone || busy) return;
    const current = sequence.current;
    const timer = setTimeout(async () => {
      try {
        const next = await status("status");
        if (current !== sequence.current) return;
        setPhone(next);
      } catch { if (current === sequence.current) setFailure(true); }
    }, 3000);
    return () => clearTimeout(timer);
  }, [phone, busy]);

  async function manage(action: Action | { type: "open" | "close" }) {
    const current = ++sequence.current;
    setBusy(true);
    notify("");
    setFailure(false);
    try {
      const change = action.type === "open" || action.type === "close";
      const next = await status(change ? action.type : "status");
      if (current !== sequence.current) return;
      setPhone(next);
      if (change) return;
      const data = await post<Inventory>("devices", action);
      if (current !== sequence.current) return;
      const added = data.grants.find(grant => grant.pending && !grants.some(old => old.id === grant.id));
      list(data.grants);
      setPort(data.port);
      if (data.invitation && added) {
        invite({ id: added.id, path: "/pair#invite=" + data.invitation });
        setName("");
      }
    } catch { if (current === sequence.current) setFailure(true); }
    finally { if (current === sequence.current) setBusy(false); }
  }

  useEffect(() => {
    if (!invited) return;
    const timer = setTimeout(() => invite(undefined), 600000);
    return () => clearTimeout(timer);
  }, [invited]);

  useEffect(() => {
    if (link) shown.current?.scrollIntoView({ block: "start" });
  }, [link]);

  return <>
    <button className="devices" onClick={() => {
      dialog.current?.showModal();
      void manage({ type: "list" });
    }}><Icon name="lock" />{t.devices}</button>
    <dialog className="device-dialog" ref={dialog} aria-labelledby="devices-title" onClose={() => {
      sequence.current++;
      setPhone(undefined);
      invite(undefined);
      setName("");
      list([]);
    }}>
      <div className="row">
        <h2 id="devices-title">{t.devices}</h2>
        <button className="square" aria-label={t.close} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
      </div>
      <div className="phone-access">
        <div className="row">
          <strong role="status">{!phone ? t.loading : phone.address ? t.open : t.closed}</strong>
          {phone && !phone.address && <button className="secondary" disabled={busy} onClick={() => manage({ type: "open" })}>
            {phone.error ? t.retry : t.openPhone}
          </button>}
          {phone?.enabled && <button className="secondary" disabled={busy} onClick={() => manage({ type: "close" })}>{t.closePhone}</button>}
        </div>
        {phone?.error && <p role="alert">{t[phone.error]}</p>}
        {phone?.address && <code>{phone.address}/pair</code>}
        {phone?.address && !link && <p>{t.needInvite}</p>}
        <p>{t.awake}</p>
      </div>
      {phone && !phone.address && <p>{t.local}</p>}
      <small>{t.scope}</small>
      <form onSubmit={event => { event.preventDefault(); void manage({ type: "invite", name: name.trim(), readable }); }}>
        <label htmlFor="device-name">{t.name}</label>
        <input id="device-name" autoComplete="off" value={name} required maxLength={64} onChange={event => setName(event.target.value)} />
        <label className="sharing"><input type="checkbox" checked={readable} onChange={event => setReadable(event.target.checked)} />{t.read}</label>
        <div className="row">
          <button type="submit" className="primary" disabled={busy || !name.trim()}>{t.create}</button>
          <button type="button" className="refresh" disabled={busy} onClick={() => manage({ type: "list" })}>
            <Icon name="refresh" />{t.refresh}
          </button>
        </div>
      </form>
      {failure && <p role="alert">{t.failed}</p>}
      {link && <div className="invitation" ref={shown}>
        {phone?.address && <Suspense fallback={<div className="invitation-code" />}><InvitationCode link={link} alt={t.qr} /></Suspense>}
        <label htmlFor="device-link">{t.link}</label>
        <input id="device-link" readOnly value={link} onFocus={event => event.target.select()} />
        <button className="secondary" onClick={async () => {
          try { await navigator.clipboard.writeText(link); notify(t.copied); }
          catch { notify(t.select); }
        }}>{t.copy}</button> <small role="status">{message}</small>
      </div>}
      {!grants.length && !busy && !failure && <p>{t.empty}</p>}
      {grants.map(grant => <div className="grant row" key={grant.id} data-pending={grant.pending}>
        <div><bdi>{grant.name}</bdi>
          <small>{grant.manageable ? t.managing : grant.readable ? t.readOnly : t.status}</small>
          <small>{grant.pending ? t.pending : t.active} · {new Date((grant.pending ? grant.expires : grant.updated) * 1000)
            .toLocaleString(language, { dateStyle: "short", timeStyle: "short" })}</small>
          {grant.readable && !grant.pending && <>
            <label className="sharing">
              <input type="checkbox" role="switch" checked={grant.manageable} disabled={busy}
                aria-describedby={"risk-" + grant.id} aria-label={t.managing + " · " + grant.name}
                onChange={event => manage({ type: "manage", id: grant.id, enabled: event.target.checked })} />
              {t.managing}
            </label>
            <small id={"risk-" + grant.id}>{t.risk}</small>
          </>}
        </div>
        <button className="secondary" disabled={busy} onClick={() => manage({ type: "revoke", id: grant.id })}>
          {grant.pending ? t.cancel : t.revoke}
        </button>
      </div>)}
    </dialog>
  </>;
}

type Item = { id: number; name: string };
type Page = { project?: number; chat?: number; cursors?: number[] };
type View = {
  manageable: boolean; control?: Control;
  revision: string; activity: "working" | "approval" | "question" | "finished" | "stopped" | "failed" | null;
  name: string; readable: boolean; project: Item | null; chat: Item | null; entries: Item[];
  messages: { id: number; body: string; agent: boolean; created: number }[]; older: boolean;
};

type PairState = "unavailable" | "invite" | "checking" | "paired" | "ended" | "invalid" | "offline";
const storageKey = "braincode.reader.device";
function savedDevice() {
  try { return localStorage.getItem(storageKey); } catch { return null; }
}

function invitationCode(value: string) {
  const text = value.trim();
  const prefix = location.origin + "/pair#invite=";
  const code = text.startsWith(prefix) ? text.slice(prefix.length) : text;
  return /^[a-f0-9]{64}$/.test(code) ? code : null;
}

export function PairingPage({ language }: { language: Language }) {
  const { settings: { clock } } = useAppearance();
  const t = copy[language];
  const [input, setInput] = useState(() => location.hash.startsWith("#invite=") ? location.href : "");
  const [notice, notify] = useState("");
  const code = invitationCode(input);
  const [initialDevice] = useState(() => location.hash ? new URLSearchParams(location.hash.slice(1)).get("device") : savedDevice());
  const device = useRef(initialDevice);
  const [state, setState] = useState<PairState>(input || !device.current ? "invite" : "checking");
  const [view, setView] = useState<View>();
  const [page, setPage] = useState<Page>({});
  const reader = useRef<HTMLElement>(null);
  const follow = useRef(false);
  const current = useRef<AbortController | null>(null);
  const failures = useRef(0);
  const changing = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const refresh = useEffectEvent(() => {
    clearTimeout(timer.current);
    if (changing.current) return;
    if (document.hidden) current.current?.abort();
    else if (device.current) void request("status");
  });

  function forget(end: PairState) {
    device.current = null;
    try { localStorage.removeItem(storageKey); } catch { /* Storage may be disabled. */ }
    history.replaceState(null, "", "/pair");
    setView(undefined);
    setPage({});
    setState(end);
  }

  async function request(type: "pair" | "status" | "disconnect", next: Page = page) {
    if (document.hidden || changing.current || (type === "pair" && !code)) return;
    clearTimeout(timer.current);
    current.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    changing.current = type !== "status";
    current.current = controller;
    let active = false;
    try {
      if (type === "pair") {
        setState("checking");
        const id = await post<string>("pair", { invitation: code }, signal);
        setInput("");
        device.current = id;
        history.replaceState(null, "", "/pair#device=" + id);
        if (document.hidden) return;
      }
      if (!device.current || !/^[a-f0-9]{32}$/.test(device.current)) {
        forget("invalid");
        return;
      }
      const endpoint = "device/" + device.current;
      if (type === "disconnect") {
        await post(endpoint, { type }, signal);
        forget("ended");
        return;
      }
      const result = await post<View | { revision: string }>(endpoint, {
        type: "view", project: next.project, chat: next.chat, before: next.cursors?.at(-1),
        revision: next === page ? view?.revision : undefined,
      }, signal);
      if (signal.aborted) return;
      if (!view) {
        try { localStorage.setItem(storageKey, device.current); } catch { /* The fragment still works. */ }
      }
      if ("messages" in result) {
        const el = reader.current;
        follow.current = next !== page ? !!next.chat && !next.cursors?.length
          : !!el && el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        if (el && next !== page) el.scrollTop = 0;
        setPage(next);
        setView(result);
      }
      const activity = "activity" in result ? result.activity : view?.activity;
      const control = "messages" in result ? result.control : view?.control;
      active = control?.phase === "connecting" || control?.phase === "running" || activity === "working" || activity === "approval" || activity === "question";
      failures.current = 0;
      setState("paired");
    } catch (error) {
      if (signal.aborted) return;
      const reason = error instanceof Error ? error.message : "";
      if (reason === "stale" || reason === "forbidden") {
        setView(undefined);
        setPage({});
        setState("unavailable");
      } else if (reason === "unauthorized") {
        forget("invalid");
      } else {
        failures.current++;
        setState("offline");
      }
    } finally {
      if (current.current === controller) {
        changing.current = false;
        current.current = null;
        if (device.current && !document.hidden && !signal.aborted) {
          const delay = failures.current ? Math.min(60000, 2000 * 2 ** failures.current) : active ? 2000 : 10000;
          timer.current = window.setTimeout(() => refresh(), delay);
        }
      }
    }
  }

  useLayoutEffect(() => {
    if (follow.current && reader.current) reader.current.scrollTop = reader.current.scrollHeight;
  }, [view]);

  useEffect(() => {
    if (input) history.replaceState(null, "", "/pair");
    else refresh();
    const reload = () => location.reload();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("hashchange", reload);
    return () => {
      clearTimeout(timer.current);
      current.current?.abort();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("hashchange", reload);
    };
  }, []);

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const el = reader.current;
    if (!view?.manageable || !viewport || !el) return;
    const resize = () => {
      el.style.height = viewport.height + "px";
      el.style.top = viewport.offsetTop + "px";
      const focused = document.activeElement;
      if (focused instanceof HTMLTextAreaElement && el.contains(focused) &&
          focused.getBoundingClientRect().bottom > viewport.offsetTop + viewport.height) {
        focused.scrollIntoView({ block: "nearest" });
      }
    };
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
      el.style.height = el.style.top = "";
    };
  }, [view?.manageable]);

  if (view?.readable) {
    const { project, chat, entries, messages } = view;
    const cursors = page.cursors ?? [];
    return <main className={view.manageable ? "reader managing" : "reader"} ref={reader}>
      <header>
        <div className="row">
          <strong>BrainCode</strong>
          <span className="device-connected" title={view.name}><Icon name="lock" />{view.manageable ? t.managing : t.readOnly}</span>
          <button className="square reader-refresh" title={t.refresh} aria-label={t.refresh}
            onClick={() => request("status")}><Icon name="refresh" /></button>
          <button className="reader-disconnect" onClick={() => request("disconnect")}>{t.disconnect}</button>
        </div>
        {state === "offline" ? <p role="alert">{t.offline}</p> : view.activity &&
          <p role="status">{view.activity === "failed" ? t.replyFailed : t[view.activity]}</p>}
      </header>
      <section>
        {project && <button className="reader-back" onClick={() => request("status", chat ? { project: project.id } : {})}>
          <Icon name="left" /><span className="truncate">{chat ? project.name : t.projects}</span>
        </button>}
        <h1>{chat?.name ?? project?.name ?? t.projects}</h1>
        {project && !chat && <h2>{t.chats}</h2>}
        {!entries.length && !messages.length && <p>{t.emptyList}</p>}
        {entries.map(entry => <button className="reader-item" key={entry.id} onClick={() =>
          request("status", project ? { project: project.id, chat: entry.id } : { project: entry.id })}>
          <Icon name={project ? "chat" : "folder"} /><bdi>{entry.name}</bdi><Icon name="right" />
        </button>)}
        {view.older && <button className="secondary reader-older" onClick={() =>
          request("status", { ...page, cursors: [...cursors, messages[0].id] })}>{t.older}</button>}
        {messages.map(message => <article className={message.agent ? undefined : "mine"} key={message.id}>
          <div className="author">{message.agent ? t.agent : t.you}
            <time title={new Date(message.created * 1000).toLocaleString(language)} dateTime={new Date(message.created * 1000).toISOString()}>
              {new Date(message.created * 1000).toLocaleString(language, { timeStyle: "short", hour12: clock === "auto" ? undefined : clock === "12" })}
            </time>
          </div>
          {message.agent ? <Reply body={message.body} language={language} live={message === messages.at(-1) && !cursors.length && ["working", "approval", "question"].includes(view.activity ?? "")} />
            : <div className="message-body">{message.body}</div>}
        </article>)}
        {view.manageable && project && chat && device.current && !cursors.length &&
          <PhoneControls key={chat.id} device={device.current} project={project.id} chat={chat.id}
            language={language} control={view.control} refresh={() => request("status")} />}
        {cursors.length > 0 && <button className="secondary reader-newer" onClick={() =>
          request("status", { ...page, cursors: cursors.slice(0, -1) })}>{t.newer}</button>}
      </section>
    </main>;
  }

  return <main className="pair-page">
    <section>
      <h1>BrainCode</h1>
      <h2>{t.devices}</h2>
      <p>{t.scope}</p>
      {state === "checking" && <p role="status">{t.loading}</p>}
      {state === "paired" && <p className="device-connected" role="status"><Icon name="check" />{t.connected} · <bdi>{view?.name}</bdi></p>}
      {state === "unavailable" && <p role="alert">{t.unavailable}</p>}
      {state === "ended" && <p role="status">{t.ended}</p>}
      {(state === "invalid" || state === "offline") && <p role="alert">{state === "invalid" ? t.invalid : t.failed}</p>}
      {!device.current && <div className="paste-invitation">
        <label htmlFor="invitation">{t.paste}</label>
        <input id="invitation" value={input} autoComplete="off" spellCheck={false} onFocus={e => e.target.select()}
          onChange={e => { setInput(e.target.value); notify(""); setState("invite"); }} />
        {input && !code && <p role="alert">{t.badLink}</p>}
        {code && <>
          <p>{t.homeHint}</p>
          <button className="secondary" disabled={state === "checking"} onClick={async () => {
            try { await navigator.clipboard.writeText(location.origin + "/pair#invite=" + code); notify(t.copied); }
            catch { notify(t.select); }
          }}>{t.copyInvitation}</button> <small role="status">{notice}</small>
        </>}
        <button className="primary" disabled={!code || state === "checking"} onClick={() => request("pair")}>{t.connect}</button>
      </div>}
      {device.current && state !== "checking" && <div className="row">
        <button className="primary" onClick={() => request("status")}>{t.refresh}</button>
        <button className="secondary" onClick={() => request("disconnect")}>{t.disconnect}</button>
      </div>}
    </section>
  </main>;
}
