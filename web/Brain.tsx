import { Icon } from "./Icon";
import { Action } from "./ActionMenu";
import { useRef, useState } from "react";
import type { Language } from "./language";
import { post, type Selection } from "./workspaceApi";
import { Markdown } from "./Reply";

const copy = {
  en: {
    setup: "Set up a new Brain", install: "Install and connect", package: "Extracted package folder",
    setupHint: "Create an empty folder and enter it above. Extract a verified official release and choose the folder containing scripts/install_v3.py below.",
    approve: "Run the installer with your account permissions? This sets up local agent hooks and skills in the empty folder.",
    update: "Update", confirmUpdate: "Download and run the official updater? Managed files and local hooks can change. Close other Brain sessions first.",
    code: "External code folder", choose: "Use folder", unlink: "Unlink", send: "Move held items",
    protected: "This conversation is in Brain. Use an absolute path outside Brain and private app data. A missing final folder will be created.",
    approveMove: "Use this folder for this project and move the listed items? Existing names will be kept.",
    destinationError: "Check the destination and permissions. Reopen Brain to see which items are still held.",
    occupied: "The original name is occupied. Nothing was replaced.", stale: "This item is no longer available.",
    recover: "Review moved items", restored: "Put back in Brain",
    moved: "Moved out of Brain", back: "Put back", busy: "Wait for running agents to finish.",
    backError: "Could not put the item back. Another item may be in its place.",
    title: "BrainCode Brain", button: "Brain", folder: "Brain folder",
    project: "Project note", restore: "Load Git version", git: "Loaded the committed copy into the editor. Review and save to restore it.",
    missing: "No readable committed copy found.",
    trust: "Choose a Brain folder you trust on this host. Connecting runs the beyin.py program inside it with your account permissions. Agents working in this folder can write notes, while BrainCode keeps code and downloads out.",
    connect: "Trust and connect", disconnect: "Disconnect", check: "Check for updates", current: "Installed", latest: "Latest",
    query: "Search memory", path: "Note path", open: "Open or create", save: "Save note", saved: "Saved", create: "New note",
    review: "Review for handoff", preview: "Preview", edit: "Edit", close: "Close", none: "No matching notes",
    hint: "Saving changes the local note. Review opens a separate copy for the next request. Nothing is sent now.",
    error: "Could not complete the operation. Check the installation, path and permissions.",
    conflict: "Save failed. The note may have changed elsewhere. Copy your edits before reopening.",
    discard: "Discard unsaved changes?", replace: "Replace the prepared handoff?", loading: "Working…",
  },
  tr: {
    setup: "Yeni İkinci Beyin kur", install: "Kur ve bağlan", package: "Paketi çıkardığın klasör",
    setupHint: "Boş bir klasör oluşturup yolunu yukarıya yaz. Doğruladığın resmî paketi aç ve scripts/install_v3.py içeren klasörü aşağıya yaz.",
    approve: "Kurucu hesap yetkilerinle çalışsın mı? Boş klasöre yerel ajan kancaları ve becerileri kurulacak.",
    update: "Güncelle", confirmUpdate: "Resmî güncelleme indirilip uygulansın mı? Yönetilen dosyalar ve yerel kancalar değişebilir. Önce diğer İkinci Beyin oturumlarını kapat.",
    code: "Harici kod klasörü", choose: "Klasörü kullan", unlink: "Bağlantıyı kaldır", send: "Bekleyenleri taşı",
    protected: "Bu sohbet İkinci Beyin içinde. İkinci Beyin ve özel uygulama verileri dışında tam bir yol yaz. Son klasör yoksa oluşturulur.",
    approveMove: "Bu proje için bu klasör kullanılsın ve listelenen öğeler taşınsın mı? Var olan adlar korunacak.",
    destinationError: "Hedefi ve izinleri kontrol et. Bekleyenleri görmek için İkinci Beyin’i yeniden aç.",
    occupied: "Özgün ad dolu. Var olan öğe korunuyor.", stale: "Bu öğe artık kullanılamıyor.",
    recover: "Taşınanları incele", restored: "İkinci Beyin’e geri kondu",
    moved: "İkinci Beyin dışına taşınanlar", back: "Geri koy", busy: "Çalışan ajanların bitmesini bekle.",
    backError: "Geri konamadı. Yerinde başka bir öğe olabilir.",
    title: "BrainCode İkinci Beyin", button: "İkinci Beyin", folder: "İkinci Beyin klasörü",
    project: "Proje notu", restore: "Git sürümünü yükle", git: "Son commit düzenleyiciye yüklendi. Geri almak için inceleyip kaydet.",
    missing: "Okunabilir bir Git kaydı bulunamadı.",
    trust: "Bu bilgisayarda güvendiğin İkinci Beyin klasörünü seç. Bağlanınca içindeki beyin.py programı hesabının yetkileriyle çalışır. Bu klasörde çalışan ajanlar not yazabilir. BrainCode kodu ve indirmeleri dışarıda tutar.",
    connect: "Güven ve bağlan", disconnect: "Bağlantıyı kes", check: "Güncellemeleri denetle", current: "Kurulu", latest: "Son sürüm",
    query: "Hafızada ara", path: "Not yolu", open: "Aç veya oluştur", save: "Notu kaydet", saved: "Kaydedildi", create: "Yeni not",
    review: "Devir için incele", preview: "Önizle", edit: "Düzenle", close: "Kapat", none: "Eşleşen not yok",
    hint: "Kaydetmek yerel notu değiştirir. İnceleme, sonraki istek için ayrı bir kopya açar. Şu an hiçbir şey gönderilmez.",
    error: "İşlem tamamlanamadı. Kurulumu, yolu ve izinleri kontrol et.",
    conflict: "Kaydedilemedi. Not dışarıda değişmiş olabilir. Yeniden açmadan önce düzenlemelerini kopyala.",
    discard: "Kaydedilmemiş değişiklikler silinsin mi?", replace: "Hazır devir metni değiştirilsin mi?", loading: "İşleniyor…",
  }
};
type Moved = { id: number; path: string; target: string; project: number | null; chat: number | null; reply: number | null; forwarded: boolean };
type Result = { destination?: string | null; available?: boolean; moved?: Moved[]; path?: string; vault?: string | null; version?: string; current?: string; latest?: string;
  rows?: { path: string; text: string }[]; content?: string | null; sha?: string | null };
type Note = { path: string; text: string; original: string; sha: string | null };
function restoreError(language: Language, cause: unknown) {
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
      const result = await post<Result>("brain", item ? { action: "restore", vault, id: item.id, owner: chat, reply } : { action: "status" });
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

export function Brain({ selection, project, language, disabled, review, attached }: {
  selection: Selection; project?: string; language: Language; disabled: boolean; review: (text: string) => void; attached: boolean;
}) {
  const t = copy[language];
  const slug = project?.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  const dialog = useRef<HTMLDialogElement>(null);
  const [vault, setVault] = useState<string | null>();
  const [source, setSource] = useState("");
  const [upgrade, setUpgrade] = useState<string>();
  const [folder, setFolder] = useState("~/Brain");
  const [path, setPath] = useState("");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Result["rows"]>();
  const [moved, setMoved] = useState<Moved[]>([]);
  const [destination, setDestination] = useState<string | null>();
  const [code, setCode] = useState("");
  const held = moved.filter(m => m.project === selection.project && !m.forwarded);
  const [note, setNote] = useState<Note>();
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const dirty = note && note.text !== note.original;
  function discard() { return !dirty || confirm(t.discard); }
  async function request(action: string, data = {}, done?: (v: Result) => void) {
    setBusy(true);
    setMessage("");
    try {
      const v = await post<Result>("brain", { ...selection, action, vault, ...data }, undefined, action === "install" || action === "update" ? 215000 : 25000);
      if (v.moved) setMoved(v.moved);
      if ("destination" in v || "vault" in v) {
        setDestination(v.destination);
        setCode(v.destination ?? "");
      }
      if (action === "connect" || action === "install") await request("status");
      if ("vault" in v) {
        if (vault !== v.vault) { setNote(undefined); setRows(undefined); setPath(""); setQuery(""); }
        setUpgrade(undefined);
        setVault(v.vault);
        setMessage(v.version ? t.current + " " + v.version : "");
      }
      await done?.(v);
    } catch (cause) {
      setMessage(cause instanceof Error && cause.message === "running" ? t.busy : action === "save" ? t.conflict : action === "committed" ? t.missing : action === "destination" ? t.destinationError : action === "restore" ? restoreError(language, cause) : t.error);
    }
    finally { setBusy(false); }
  }
  async function open(source: string, projectNote = false) {
    if (!projectNote && !discard()) return;
    await request(projectNote ? "project" : "read", projectNote ? { slug } : { path: source }, async v => {
      if (projectNote && v.path) { await open(v.path); return; }
      setNote({ path: source, text: v.content ?? "", original: v.content ?? "", sha: v.sha ?? null });
      setPath(source); setPreview(false); setRows(undefined);
      if (!v.sha) setMessage(t.create);
    });
  }
  function search() {
    if (query.trim() && !busy) void request("search", { query }, v => setRows(v.rows));
  }
  function save() {
    if (!note || busy || !dirty) return;
    void request("save", { path: note.path, expected: note.sha, original: note.sha ? note.original : null, content: note.text }, v => {
      setNote({ ...note, original: note.text, sha: v.sha! }); setMessage(t.saved);
    });
  }
  return <>
    <Action><button type="button" onClick={() => { dialog.current?.showModal(); void request("status"); }}><Icon name="files" />{t.button}</button></Action>
    <dialog className="brain" ref={dialog} aria-label={t.title} onCancel={e => {
      if (busy || !discard()) e.preventDefault(); else setNote(undefined);
    }} onKeyDown={e => {
      e.stopPropagation();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") { e.preventDefault(); save(); }
    }}>
      <h2>{t.title}</h2>
      <fieldset disabled={busy}>
        {vault === null && <>
          <p>{t.trust}</p>
          <div className="row"><input aria-label={t.folder} value={folder} onChange={e => setFolder(e.target.value)} />
            <button type="button" className="primary" disabled={!folder.trim()} onClick={() => void request("connect", { folder })}>{t.connect}</button></div>
          <details><summary>{t.setup}</summary>
            <p>{t.setupHint}</p>
            <div className="row"><input aria-label={t.package} placeholder={t.package} value={source} onChange={e => setSource(e.target.value)} />
              <button type="button" disabled={!source.trim() || !folder.trim()} onClick={() => {
                if (confirm([t.approve, source, folder].join("\n"))) void request("install", { folder, package: source });
              }}>{t.install}</button>
            </div>
          </details>
        </>}
        {vault && <>
          <small>{vault}</small>
          <div className="row">
            {slug && <button type="button" onClick={() => void open("", true)}>{t.project}</button>}
            <button type="button" onClick={() => {
              setUpgrade(undefined);
              void request("check", {}, v => {
                setMessage(t.current + " " + v.current + " · " + t.latest + " " + v.latest);
                if (v.available) setUpgrade(v.latest);
              });
            }}>{t.check}</button>
            {upgrade && <button type="button" disabled={!!dirty} onClick={() => {
              if (confirm([t.confirmUpdate, vault, upgrade].join("\n"))) void request("update", { version: upgrade }, v => {
                setUpgrade(undefined); setMessage(t.current + " " + v.current);
              });
            }}>{t.update} · {upgrade}</button>}
            <button type="button" onClick={() => { if (discard()) void request("disconnect"); }}>{t.disconnect}</button>
          </div>
          {destination !== undefined && <details open={held.length > 0}>
            <summary>{t.code}{destination && <small>{destination}</small>}</summary>
            <p>{t.protected}</p>
            <div className="row">
              <input aria-label={t.code} placeholder={t.code} value={code} onChange={e => setCode(e.target.value)} />
              <button type="button" disabled={!code.trim() || (code === destination && !held.length)} onClick={() => {
                if (confirm([t.approveMove, code, ...held.map(m => m.path)].join("\n")))
                  void request("destination", { folder: code, ids: held.map(m => m.id) });
              }}>{held.length ? t.send + " · " + held.length : t.choose}</button>
              {destination && <button type="button" onClick={() => void request("destination", { folder: null, ids: [] })}>{t.unlink}</button>}
            </div>
          </details>}
          {!!moved.length && <details className="brain-moved"><summary>{t.moved} · {moved.length}</summary>{moved.map(m =>
            <div className="row" key={m.id}><span>{m.path}<small>{m.target}</small></span>
              <button type="button" onClick={() => void request("restore", { id: m.id, owner: m.chat, reply: m.reply })}>{t.back}</button></div>)}</details>}
          <div className="row">
            <input aria-label={t.query} placeholder={t.query} value={query} onChange={e => setQuery(e.target.value)}
              onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); search(); } }} />
            <button type="button" disabled={!query.trim()} onClick={search}>{t.query}</button>
          </div>
          {rows && <div className="brain-results">{!rows.length && t.none}{rows.map(r =>
            <button type="button" key={r.path} onClick={() => open(r.path)}>{r.path}<small>{r.text.slice(0, 120)}</small></button>)}</div>}
          <div className="row"><input aria-label={t.path} placeholder="Projects/example.md" value={path} onChange={e => setPath(e.target.value)} />
            <button type="button" disabled={!path.trim()} onClick={() => open(path)}>{t.open}</button></div>
          {note && <>
            <div className="row"><strong>{note.path}{dirty && " *"}</strong>
              <button type="button" onClick={() => setPreview(!preview)}>{preview ? t.edit : t.preview}</button></div>
            {preview ? <div className="plan-preview"><Markdown language={language} body={note.text} /></div> :
              <textarea aria-label={note.path} value={note.text} onChange={e => { setNote({ ...note, text: e.target.value }); setMessage(""); }} />}
            <small>{t.hint}</small>
            <div className="row">
              {note.sha && <button type="button" onClick={() => {
                if (discard()) void request("committed", { path: note.path }, v => {
                  setNote({ ...note, text: v.content! }); setPreview(false); setMessage(t.git);
                });
              }}>{t.restore}</button>}
              <button type="button" disabled={!dirty} onClick={save}>{t.save}</button>
              <button type="button" className="primary" disabled={disabled || !note.text.trim()} onClick={() => {
                if (attached && !confirm(t.replace)) return;
                dialog.current?.close(); review(note.text);
              }}>{t.review}</button>
            </div>
          </>}
        </>}
      </fieldset>
      <footer className="row"><small role="status">{busy ? t.loading : message}</small>
        <button type="button" disabled={busy} onClick={() => { if (discard()) { setNote(undefined); dialog.current?.close(); } }}>{t.close}</button></footer>
    </dialog>
  </>;
}
