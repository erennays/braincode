import { useRef, useState } from "react";
import type { Language } from "./language";
import { post } from "./workspaceApi";
import { Markdown } from "./Reply";

const copy = {
  en: {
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
type Moved = { id: number; path: string; target: string };
type Result = { moved?: Moved[]; path?: string; vault?: string | null; version?: string; current?: string; latest?: string;
  rows?: { path: string; text: string }[]; content?: string | null; sha?: string | null };
type Note = { path: string; text: string; original: string; sha: string | null };
export function Brain({ project, language, disabled, review, attached }: {
  project?: string; language: Language; disabled: boolean; review: (text: string) => void; attached: boolean;
}) {
  const t = copy[language];
  const slug = project?.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  const dialog = useRef<HTMLDialogElement>(null);
  const [vault, setVault] = useState<string | null>();
  const [folder, setFolder] = useState("~/Brain");
  const [path, setPath] = useState("");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Result["rows"]>();
  const [moved, setMoved] = useState<Moved[]>([]);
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
      const v = await post<Result>("brain", { action, vault, ...data }, undefined, 25000);
      if (v.moved) setMoved(v.moved);
      if ("vault" in v) {
        if (vault !== v.vault) { setNote(undefined); setRows(undefined); setPath(""); setQuery(""); }
        setVault(v.vault);
        setMessage(v.version ? t.current + " " + v.version : "");
      }
      await done?.(v);
    } catch (cause) {
      setMessage(action === "save" ? t.conflict : action === "committed" ? t.missing : action !== "restore" ? t.error
        : cause instanceof Error && cause.message === "running" ? t.busy : t.backError);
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
    <button type="button" onClick={() => { dialog.current?.showModal(); void request("status"); }}>{t.button}</button>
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
        </>}
        {vault && <>
          <small>{vault}</small>
          <div className="row">
            {slug && <button type="button" onClick={() => void open("", true)}>{t.project}</button>}
            <button type="button" onClick={() => void request("check", {}, v => setMessage(t.current + " " + v.current + " · " + t.latest + " " + v.latest))}>{t.check}</button>
            <button type="button" onClick={() => { if (discard()) void request("disconnect"); }}>{t.disconnect}</button>
          </div>
          {!!moved.length && <details className="brain-moved"><summary>{t.moved} · {moved.length}</summary>{moved.map(m =>
            <div className="row" key={m.id}><span>{m.path}<small>{m.target}</small></span>
              <button type="button" onClick={() => void request("restore", { id: m.id })}>{t.back}</button></div>)}</details>}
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
