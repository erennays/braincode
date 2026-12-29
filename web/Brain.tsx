import { shortcutOf, withKeys } from "./shortcuts";
import { useEffect, useRef, useState } from "react";
import { restoreError, type Moved } from "./BrainRecovery";
import { Icon } from "./Icon";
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
    moved: "Moved out of Brain", back: "Put back", busy: "Wait for running agents to finish.",
    folder: "Brain folder",
    project: "Project note", restore: "Load Git version", git: "Loaded the committed copy into the editor. Review and save to restore it.",
    missing: "No readable committed copy found.",
    trust: "Choose a Brain folder you trust on this host. Connecting runs the beyin.py program inside it with your account permissions. Agents working in this folder can write notes, while BrainCode keeps code and downloads out.",
    connect: "Trust and connect", disconnect: "Disconnect", check: "Check for updates", current: "Installed", latest: "Latest",
    query: "Search memory", path: "Note path", open: "Open or create", save: "Save note", saved: "Saved", create: "New note",
    review: "Review for handoff", preview: "Preview", edit: "Edit", connection: "Connection settings", ready: "Needs an open conversation with a connected agent.", none: "No matching notes",
    hint: "Saving changes the local note. Review opens a separate copy for the next request. Nothing is sent now.",
    error: "Could not complete the operation. Check the installation, path and permissions.",
    conflict: "Save failed. The note may have changed elsewhere. Copy your edits before reopening.",
    discard: "Discard unsaved changes?", replace: "Replace the prepared handoff?", loading: "Working…",
  },
  tr: {
    setup: "Yeni Second Brain kur", install: "Kur ve bağlan", package: "Paketi çıkardığın klasör",
    setupHint: "Boş bir klasör oluşturup yolunu yukarıya yaz. Doğruladığın resmî paketi aç ve scripts/install_v3.py içeren klasörü aşağıya yaz.",
    approve: "Kurucu hesap yetkilerinle çalışsın mı? Boş klasöre yerel ajan kancaları ve skill’leri kurulacak.",
    update: "Güncelle", confirmUpdate: "Resmî güncelleme indirilip uygulansın mı? Yönetilen dosyalar ve yerel kancalar değişebilir. Önce diğer Second Brain oturumlarını kapat.",
    code: "Harici kod klasörü", choose: "Klasörü kullan", unlink: "Bağlantıyı kaldır", send: "Bekleyenleri taşı",
    protected: "Bu sohbet Second Brain içinde. Second Brain ve özel uygulama verileri dışında tam bir yol yaz. Son klasör yoksa oluşturulur.",
    approveMove: "Bu proje için bu klasör kullanılsın ve listelenen öğeler taşınsın mı? Var olan adlar korunacak.",
    destinationError: "Hedefi ve izinleri kontrol et. Bekleyenleri görmek için Second Brain’i yeniden aç.",
    moved: "Second Brain dışına taşınanlar", back: "Geri koy", busy: "Çalışan ajanların bitmesini bekle.",
    folder: "Second Brain klasörü",
    project: "Proje notu", restore: "Git sürümünü yükle", git: "Son commit düzenleyiciye yüklendi. Geri almak için inceleyip kaydet.",
    missing: "Okunabilir bir Git kaydı bulunamadı.",
    trust: "Bu bilgisayarda güvendiğin Second Brain klasörünü seç. Bağlanınca içindeki beyin.py programı hesabının yetkileriyle çalışır. Bu klasörde çalışan ajanlar not yazabilir. BrainCode kodu ve indirmeleri dışarıda tutar.",
    connect: "Güven ve bağlan", disconnect: "Bağlantıyı kes", check: "Güncellemeleri denetle", current: "Kurulu", latest: "Son sürüm",
    query: "Hafızada ara", path: "Not yolu", open: "Aç veya oluştur", save: "Notu kaydet", saved: "Kaydedildi", create: "Yeni not",
    review: "Handoff için incele", preview: "Önizle", edit: "Düzenle", connection: "Bağlantı ayarları", ready: "Bunun için açık bir sohbet ve bağlı bir ajan gerekiyor.", none: "Eşleşen not yok",
    hint: "Kaydetmek yerel notu değiştirir. İnceleme, sonraki istek için ayrı bir kopya açar. Şu an hiçbir şey gönderilmez.",
    error: "İşlem tamamlanamadı. Kurulumu, yolu ve izinleri kontrol et.",
    conflict: "Kaydedilemedi. Not dışarıda değişmiş olabilir. Yeniden açmadan önce düzenlemelerini kopyala.",
    discard: "Kaydedilmemiş değişiklikler silinsin mi?", replace: "Hazır handoff metni değiştirilsin mi?", loading: "İşleniyor…",
  }
};
type Result = { destination?: string | null; available?: boolean; moved?: Moved[]; path?: string; vault?: string | null; version?: string; current?: string; latest?: string;
  rows?: { path: string; text: string }[]; content?: string | null; sha?: string | null };
type Note = { path: string; text: string; original: string; sha: string | null };

/** Unsaved notes outlive their tab, so changing the conversation never drops them. */
const unsaved = new Map<number | null, Note>();

function useBrain(selection: Selection, language: Language) {
  const t = copy[language];
  const [vault, setVault] = useState<string | null>();
  const [moved, setMoved] = useState<Moved[]>([]);
  const [destination, setDestination] = useState<string | null>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function request(action: string, data = {}, done?: (v: Result) => void) {
    setBusy(true);
    setMessage("");
    try {
      const v = await post<Result>("brain", { ...selection, action, vault, ...data }, undefined, action === "install" || action === "update" ? 215000 : 25000);
      if (v.moved) setMoved(v.moved);
      if ("destination" in v || "vault" in v) setDestination(v.destination);
      if (action === "connect" || action === "install") await request("status");
      if ("vault" in v) {
        setVault(v.vault);
        setMessage(v.version ? t.current + " " + v.version : "");
      }
      await done?.(v);
    } catch (cause) {
      setMessage(cause instanceof Error && cause.message === "running" ? t.busy : action === "save" ? t.conflict : action === "committed" ? t.missing : action === "destination" ? t.destinationError : action === "restore" ? restoreError(language, cause) : t.error);
    }
    finally { setBusy(false); }
  }
  return { vault, moved, destination, busy, message, setMessage, request };
}

/** Connects, updates and disconnects Brain. Settings and an unconnected panel share this form. */
function Connection({ selection, language, brain }: { selection: Selection; language: Language; brain: ReturnType<typeof useBrain> }) {
  const t = copy[language];
  const { vault, moved, destination, setMessage, request } = brain;
  const [source, setSource] = useState("");
  const [upgrade, setUpgrade] = useState<string>();
  const [folder, setFolder] = useState("~/Brain");
  const [edited, setCode] = useState<string>();
  const code = edited ?? destination ?? "";
  const held = moved.filter(m => m.project === selection.project && !m.forwarded);
  const draft = (vault === null && (folder !== "~/Brain" || !!source)) || (edited !== undefined && edited !== destination);
  return <div className="brain-connection" data-draft={draft}>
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
        <button type="button" onClick={() => {
          setUpgrade(undefined);
          void request("check", {}, v => {
            setMessage(t.current + " " + v.current + " · " + t.latest + " " + v.latest);
            if (v.available) setUpgrade(v.latest);
          });
        }}>{t.check}</button>
        {upgrade && <button type="button" disabled={unsaved.size > 0} onClick={() => {
          if (confirm([t.confirmUpdate, vault, upgrade].join("\n"))) void request("update", { version: upgrade }, v => {
            setUpgrade(undefined); setMessage(t.current + " " + v.current);
          });
        }}>{t.update} · {upgrade}</button>}
        <button type="button" onClick={() => { if (!unsaved.size || confirm(t.discard)) { unsaved.clear(); void request("disconnect"); } }}>{t.disconnect}</button>
      </div>
      {destination !== undefined && <details open={held.length > 0}>
        <summary>{t.code}{destination && <small>{destination}</small>}</summary>
        <p>{t.protected}</p>
        <div className="row">
          <input aria-label={t.code} placeholder={t.code} value={code} onChange={e => setCode(e.target.value)} />
          <button type="button" disabled={!code.trim() || (code === destination && !held.length)} onClick={() => {
            if (confirm([t.approveMove, code, ...held.map(m => m.path)].join("\n")))
              void request("destination", { folder: code, ids: held.map(m => m.id) }, () => setCode(undefined));
          }}>{held.length ? t.send + " · " + held.length : t.choose}</button>
          {destination && <button type="button" onClick={() => void request("destination", { folder: null, ids: [] }, () => setCode(undefined))}>{t.unlink}</button>}
        </div>
      </details>}
      {!!moved.length && <details className="brain-moved"><summary>{t.moved} · {moved.length}</summary>{moved.map(m =>
        <div className="row" key={m.id}><span>{m.path}<small>{m.target}</small></span>
          <button type="button" onClick={() => void request("restore", { id: m.id, owner: m.chat, reply: m.reply })}>{t.back}</button></div>)}</details>}
    </>}
  </div>;
}

export function BrainSettings({ selection, language }: { selection: Selection; language: Language }) {
  const brain = useBrain(selection, language);
  useEffect(() => { void brain.request("status"); }, []);
  return <div className="brain">
    <fieldset disabled={brain.busy}><Connection selection={selection} language={language} brain={brain} /></fieldset>
    <small role="status">{brain.busy ? copy[language].loading : brain.message}</small>
  </div>;
}

export type Reviewer = { ready: boolean; attached: boolean; review: (text: string) => void };

export function BrainPanel({ selection, project, language, stamp, reviewer, openSettings }: {
  selection: Selection; project?: string; language: Language; reviewer?: Reviewer; openSettings: () => void;
  /** Changes when Settings may have connected another folder. */
  stamp: number;
}) {
  const t = copy[language];
  const slug = project?.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  const brain = useBrain(selection, language);
  const { vault, busy, message, setMessage, request } = brain;
  const [note, setNote] = useState(() => unsaved.get(selection.project));
  const [path, setPath] = useState(note?.path ?? "");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Result["rows"]>();
  const [preview, setPreview] = useState(false);
  const known = useRef<string | null>(undefined);
  const dirty = note && note.text !== note.original;
  useEffect(() => {
    if (dirty) unsaved.set(selection.project, note);
    else unsaved.delete(selection.project);
  }, [note]);
  useEffect(() => { void request("status"); }, [stamp]);
  useEffect(() => {
    if (vault === undefined) return;
    if (known.current !== undefined && known.current !== vault) { setNote(undefined); setRows(undefined); setPath(""); setQuery(""); }
    known.current = vault;
  }, [vault]);
  function discard() { return !dirty || confirm(t.discard); }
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
  return <section className="brain brain-panel" onKeyDown={e => {
    if (shortcutOf(e) === "save") { e.preventDefault(); save(); }
  }}>
    <fieldset disabled={busy}>
      {vault === null && <Connection selection={selection} language={language} brain={brain} />}
      {vault && <>
        <div className="row brain-top"><small className="truncate" title={vault}>{vault}</small>
          {slug && <button type="button" className="secondary" onClick={() => void open("", true)}>{t.project}</button>}
          <button type="button" className="square" title={t.connection} aria-label={t.connection} onClick={openSettings}><Icon name="gear" /></button></div>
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
            <button type="button" title={withKeys(t.save, "save")} disabled={!dirty} onClick={save}>{t.save}</button>
            <button type="button" className="primary" disabled={!reviewer?.ready || !note.text.trim()} title={reviewer?.ready ? undefined : t.ready} onClick={() => {
              if (reviewer?.attached && !confirm(t.replace)) return;
              reviewer?.review(note.text);
            }}>{t.review}</button>
          </div>
        </>}
      </>}
    </fieldset>
    <small role="status">{busy ? t.loading : message}</small>
  </section>;
}
