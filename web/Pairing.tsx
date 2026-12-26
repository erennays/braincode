import { Reply } from "./Reply";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { post } from "./workspaceApi";
import "./pairing.css";

const copy = {
  en: {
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

type Grant = { id: string; name: string; pending: boolean; readable: boolean; updated: number; expires: number };
type Inventory = { port: number; grants: Grant[]; invitation: string | null };
type Action = { type: "list" } | { type: "invite"; name: string; readable: boolean } | { type: "revoke"; id: string };

export function Devices({ language }: { language: Language }) {
  const t = copy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [grants, list] = useState<Grant[]>([]);
  const [link, setLink] = useState("");
  const [name, setName] = useState("");
  const [readable, setReadable] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(false);
  const [message, notify] = useState("");
  const sequence = useRef(0);

  async function manage(action: Action) {
    const current = ++sequence.current;
    setBusy(true);
    setLink("");
    notify("");
    setFailure(false);
    try {
      const data = await post<Inventory>("devices", action);
      if (current !== sequence.current) return;
      list(data.grants);
      if (data.invitation) {
        setLink("http://127.0.0.1:" + data.port + "/pair#invite=" + data.invitation);
        setName("");
      }
    } catch { if (current === sequence.current) setFailure(true); }
    finally { if (current === sequence.current) setBusy(false); }
  }

  useEffect(() => {
    if (!link) return;
    const timer = setTimeout(() => setLink(""), 600000);
    return () => clearTimeout(timer);
  }, [link]);

  return <>
    <button className="devices" onClick={() => {
      dialog.current?.showModal();
      void manage({ type: "list" });
    }}><Icon name="lock" />{t.devices}</button>
    <dialog className="device-dialog" ref={dialog} aria-labelledby="devices-title" onClose={() => {
      sequence.current++;
      setLink("");
      setName("");
      list([]);
    }}>
      <div className="row">
        <h2 id="devices-title">{t.devices}</h2>
        <button className="square" aria-label={t.close} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
      </div>
      <p>{t.local}</p>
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
      {link && <div className="invitation">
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
          <small>{grant.readable ? t.readOnly : t.status}</small>
          <small>{grant.pending ? t.pending : t.active} · {new Date((grant.pending ? grant.expires : grant.updated) * 1000)
            .toLocaleString(language, { dateStyle: "short", timeStyle: "short" })}</small>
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
  name: string; readable: boolean; project: Item | null; chat: Item | null; entries: Item[];
  messages: { id: number; body: string; agent: boolean; created: number }[]; older: boolean;
};

type PairState = "unavailable" | "invite" | "checking" | "paired" | "ended" | "invalid" | "offline";

export function PairingPage({ language }: { language: Language }) {
  const t = copy[language];
  const invitation = useRef(new URLSearchParams(location.hash.slice(1)).get("invite"));
  const device = useRef(new URLSearchParams(location.hash.slice(1)).get("device"));
  const [state, setState] = useState<PairState>(invitation.current ? "invite" : "checking");
  const [view, setView] = useState<View>();
  const [page, setPage] = useState<Page>({});

  async function request(type: "pair" | "status" | "disconnect", next: Page = page) {
    setView(undefined);
    setState("checking");
    try {
      if (type === "pair" && invitation.current) {
        const id = await post<string>("pair", { invitation: invitation.current });
        invitation.current = null;
        device.current = id;
        history.replaceState(null, "", "/pair#device=" + id);
      }
      if (!device.current || !/^[a-f0-9]{32}$/.test(device.current)) {
        setState("invalid");
        return;
      }
      const endpoint = "device/" + device.current;
      if (type === "disconnect") {
        await post(endpoint, { type });
        history.replaceState(null, "", "/pair");
        setState("ended");
      } else {
        const result = await post<View>(endpoint, {
          type: "view", project: next.project, chat: next.chat, before: next.cursors?.at(-1),
        });
        setPage(next);
        setView(result);
        setState("paired");
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : "";
      if (reason === "stale" || reason === "forbidden") {
        setPage({});
        setState("unavailable");
      } else setState(reason === "unauthorized" ? "invalid" : "offline");
    }
  }

  useEffect(() => {
    if (invitation.current) history.replaceState(null, "", "/pair");
    else void request("status");
    const reload = () => location.reload();
    window.addEventListener("hashchange", reload);
    return () => window.removeEventListener("hashchange", reload);
  }, []);

  if (view?.readable) {
    const { project, chat, entries, messages } = view;
    const cursors = page.cursors ?? [];
    return <main className="reader">
      <header>
        <div className="row">
          <strong>BrainCode</strong>
          <span className="device-connected" title={view.name}><Icon name="lock" />{t.readOnly}</span>
          <button className="square reader-refresh" title={t.refresh} aria-label={t.refresh}
            onClick={() => request("status")}><Icon name="refresh" /></button>
          <button className="reader-disconnect" onClick={() => request("disconnect")}>{t.disconnect}</button>
        </div>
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
        {messages.map(message => <article key={message.id}>
          <div className="author">{message.agent ? t.agent : t.you}
            <time dateTime={new Date(message.created * 1000).toISOString()}>
              {new Date(message.created * 1000).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" })}
            </time>
          </div>
          {message.agent ? <Reply body={message.body} language={language} />
            : <div className="message-body">{message.body}</div>}
        </article>)}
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
      {(state === "invite" || state === "paired" || state === "unavailable" || state === "offline") && <div className="row">
        <button className="primary" onClick={() => request(invitation.current ? "pair" : "status")}>
          {invitation.current ? t.connect : t.refresh}
        </button>
        {state === "paired" && <button className="secondary" onClick={() => request("disconnect")}>{t.disconnect}</button>}
      </div>}
    </section>
  </main>;
}
