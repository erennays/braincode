import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { post } from "./workspaceApi";
import "./pairing.css";

const copy = {
  en: {
    devices: "Device pairing", local: "Local test only. Open the invitation in another browser on this computer.",
    scope: "This session can only check its connection. It expires after 30 days of inactivity.",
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
    scope: "Bu oturum yalnızca bağlantı durumunu gösterir. 30 gün kullanılmazsa sona erer.",
    name: "Cihaz adı", create: "Davet oluştur", link: "Tek kullanımlık bağlantı · 10 dakika",
    copy: "Bağlantıyı kopyala", copied: "Kopyalandı", select: "Bağlantıyı seçip elle kopyala.",
    refresh: "Yenile", close: "Kapat", pending: "Davetin son geçerlilik zamanı", active: "Son etkinlik",
    cancel: "Daveti iptal et", revoke: "Erişimi kaldır", empty: "Bekleyen davet veya eşleşmiş cihaz yok.",
    connect: "Bu tarayıcıyı eşleştir", connected: "Tarayıcı eşleşti", disconnect: "Bağlantıyı kes",
    ended: "Oturum sona erdi.", invalid: "Davet veya oturum geçersiz. Sunucudan yeni bağlantı al.",
    failed: "Sunucuya ulaşılamadı. Bağlantıyı kontrol edip tekrar dene.", loading: "Bağlantı kontrol ediliyor…",
  },
};

type Grant = { id: string; name: string; pending: boolean; updated: number; expires: number };
type Inventory = { grants: Grant[]; invitation: string | null };
type Action = { type: "list" } | { type: "invite"; name: string } | { type: "revoke"; id: string };

export function Devices({ language }: { language: Language }) {
  const t = copy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [grants, list] = useState<Grant[]>([]);
  const [link, setLink] = useState("");
  const [name, setName] = useState("");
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
        setLink(location.origin + "/pair#invite=" + data.invitation);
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
      <form onSubmit={event => { event.preventDefault(); void manage({ type: "invite", name: name.trim() }); }}>
        <label htmlFor="device-name">{t.name}</label>
        <input id="device-name" autoComplete="off" value={name} required maxLength={64} onChange={event => setName(event.target.value)} />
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

type PairState = "invite" | "checking" | "paired" | "ended" | "invalid" | "offline";

export function PairingPage({ language }: { language: Language }) {
  const t = copy[language];
  const invitation = useRef(new URLSearchParams(location.hash.slice(1)).get("invite"));
  const device = useRef(new URLSearchParams(location.hash.slice(1)).get("device"));
  const [state, setState] = useState<PairState>(invitation.current ? "invite" : "checking");
  const [name, setName] = useState("");

  async function request(type: "pair" | "status" | "disconnect") {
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
      const label = await post<string>("device/" + device.current, { type: type === "disconnect" ? type : "status" });
      setName(label);
      if (type === "disconnect") {
        history.replaceState(null, "", "/pair");
        setState("ended");
      } else setState("paired");
    } catch (error) {
      setState(error instanceof Error && error.message === "unauthorized" ? "invalid" : "offline");
    }
  }

  useEffect(() => {
    if (invitation.current) history.replaceState(null, "", "/pair");
    else void request("status");
    const reload = () => location.reload();
    window.addEventListener("hashchange", reload);
    return () => window.removeEventListener("hashchange", reload);
  }, []);

  return <main className="pair-page">
    <section>
      <h1>BrainCode</h1>
      <h2>{t.devices}</h2>
      <p>{t.scope}</p>
      {state === "checking" && <p role="status">{t.loading}</p>}
      {state === "paired" && <p className="device-connected" role="status"><Icon name="check" />{t.connected} · <bdi>{name}</bdi></p>}
      {state === "ended" && <p role="status">{t.ended}</p>}
      {(state === "invalid" || state === "offline") && <p role="alert">{state === "invalid" ? t.invalid : t.failed}</p>}
      {(state === "invite" || state === "paired" || state === "offline") && <div className="row">
        <button className="primary" onClick={() => request(invitation.current ? "pair" : "status")}>
          {invitation.current ? t.connect : t.refresh}
        </button>
        {state === "paired" && <button className="secondary" onClick={() => request("disconnect")}>{t.disconnect}</button>}
      </div>}
    </section>
  </main>;
}
