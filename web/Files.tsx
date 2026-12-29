import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Language } from "./language";
import { Icon } from "./Icon";
import { openIn } from "./editors";
import { fileEdit } from "./fileEdit";
import { Markdown } from "./Reply";
import { shortcutOf } from "./shortcuts";
import { openEditor, post, type Project } from "./workspaceApi";
import "./files.css";

type Entry = { path: string; directory: boolean; line: number | null };
type View =
  | { kind: "list"; entries: Entry[]; limited: boolean }
  | { kind: "text"; text: string }
  | { kind: "binary" | "large" };

const copy = {
  en: {
    files: "Files", search: "Find names or text in this folder", hidden: "Include hidden and build folders",
    error: "Could not open this path.", back: "Up one folder", refresh: "Refresh",
    empty: "No files found.", limited: "Partial results. Try a smaller folder.",
    large: "This file exceeds the 256 KiB preview limit.", binary: "No UTF-8 text preview available.",
    loading: "Loading…", add: "Add to draft", line: "Line", select: "Choose a line number. Shift-click to extend the selection.",
    previous: "Previous lines", next: "Next lines",
    edit: "Edit file", save: "Save", cancel: "Discard changes", formatted: "Formatted", source: "Source", unsaved: "Unsaved changes",
    discard: "Discard your changes to this file?", stale: "This file changed on disk after you opened it. Your text was not saved.", failed: "Could not save this file.", reload: "Load the new version",
  },
  tr: {
    files: "Dosyalar", search: "Klasörde ad veya içerik ara", hidden: "Gizli klasörleri ve derleme çıktılarını göster",
    error: "Bu yol açılamadı.", back: "Üst klasör", refresh: "Yenile",
    empty: "Dosya bulunamadı.", limited: "Sonuçlar sınırlı. Daha küçük bir klasörde dene.",
    large: "Dosya 256 KiB önizleme sınırını aşıyor.", binary: "Bu dosya UTF-8 metni olarak görüntülenemiyor.",
    loading: "Yükleniyor…", add: "Taslağa ekle", line: "Satır", select: "Satır numarasını seç. Aralığı genişletmek için Shift ile tıkla.",
    previous: "Önceki satırlar", next: "Sonraki satırlar",
    edit: "Dosyayı düzenle", save: "Kaydet", cancel: "Vazgeç", formatted: "Biçimli", source: "Kaynak", unsaved: "Kaydedilmedi",
    discard: "Bu dosyadaki değişikliklerin silinsin mi?", stale: "Dosya sen açtıktan sonra diskte değişti. Yazdıkların kaydedilmedi.", failed: "Dosya kaydedilemedi.", reload: "Yeni halini yükle",
  },
};

type Edit = { before: string; text: string };
type Props = { saved: () => void; project: Project; language: Language; editor?: string; visible: boolean; target?: { path: string }; attach?: (text: string) => void };

export function Files({ project, language, editor, visible, target, attach, saved }: Props) {
  const t = copy[language];
  const [directory, setDirectory] = useState(true);
  const [path, setPath] = useState("");
  const [hidden, setHidden] = useState(false);
  const [query, setQuery] = useState("");
  const [retry, setRetry] = useState(0);
  const [range, select] = useState<[number, number]>();
  const [page, setPage] = useState(0);
  const [view, setView] = useState<View | null>();
  const [raw, showRaw] = useState(false);
  const [edit, setEdit] = useState<Edit>();
  const [problem, report] = useState<"stale" | "failed">();
  const [saving, setSaving] = useState(false);
  const store = "braincode.edit." + JSON.stringify([project.folder, path]);
  const markdown = !directory && /\.(md|markdown|mdx)$/i.test(path);
  const list = useRef<HTMLDivElement>(null);
  const shown = useRef(store);
  useLayoutEffect(() => { shown.current = store; }, [store]);
  const pageSize = 400;
  const start = range ? Math.min(...range) : 0;
  const end = range ? Math.max(...range) : 0;
  const location = path + (range ? ":" + start + (start === end ? "" : "-" + end) : "");

  /** Unsaved text stays in this tab, so moving to another file or conversation does not lose it. */
  function change(next?: Edit) {
    setEdit(next);
    try {
      if (next && next.text !== next.before) sessionStorage.setItem(store, JSON.stringify(next));
      else sessionStorage.removeItem(store);
    } catch { /* The text still stays while this file is open. */ }
  }
  async function save() {
    if (!edit || saving) return;
    const { restore } = fileEdit(edit.before);
    setSaving(true);
    try {
      await post("files/write", { project: project.id, chat: project.chat, folder: project.folder, path, before: edit.before, text: restore(edit.text) });
      // Another file may be open by now. Then only the kept text of this one goes.
      if (shown.current !== store) sessionStorage.removeItem(store);
      else {
        setView({ kind: "text", text: restore(edit.text) });
        change(undefined);
        report(undefined);
      }
      saved();
    } catch (error) { if (shown.current === store) report((error as Error).message === "stale" ? "stale" : "failed"); }
    setSaving(false);
  }
  function leave() {
    if (edit && edit.text !== fileEdit(edit.before).text && !confirm(t.discard)) return;
    change(undefined);
    report(undefined);
    setRetry(retry + 1);
  }

  function navigate(next: string, isFolder: boolean, line?: number | null) {
    let kept: Edit | undefined;
    try { kept = isFolder ? undefined : JSON.parse(sessionStorage.getItem("braincode.edit." + JSON.stringify([project.folder, next])) ?? "null") ?? undefined; }
    catch { /* Start from the file on disk. */ }
    setEdit(kept);
    report(undefined);
    showRaw(!!line);
    setDirectory(isFolder);
    setView(undefined);
    setQuery("");
    select(line ? [line, line] : undefined);
    setPage(line ? Math.floor((line - 1) / pageSize) : 0);
    setPath(next);
  }

  const [seen, see] = useState<object>();
  if (target && target !== seen) {
    see(target);
    navigate(target.path, false);
  }

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      post<View>("files", { project: project.id, chat: project.chat, folder: project.folder, path, hidden, query }, controller.signal)
        .then(result => { if (controller.signal.aborted) return;
          // Returning to this tab reloads the view, but an unchanged one keeps its scroll position.
          setView(old => JSON.stringify(old) === JSON.stringify(result) ? old : result); })
        .catch(() => { if (!controller.signal.aborted) setView(null); });
    }, query ? 250 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [project.id, project.folder, path, hidden, query, retry, visible]);

  useEffect(() => {
    const box = list.current;
    if (!box) return;
    box.scrollTo(0, 0);
    box.querySelector("[aria-pressed=true]")?.scrollIntoView({ block: "center" });
  }, [view, page]);

  const lines = view?.kind === "text" ? view.text.split(/\r?\n/) : [];
  return <section className="file-panel" aria-label={t.files}>
    <div className="file-bar">
      {path && <button className="square file-up" title={t.back} aria-label={t.back}
        onClick={() => navigate(path.split("/").slice(0, -1).join("/"), true)}><Icon name="left" /></button>}
      <b title={path || project.name} className="truncate folder-path"><bdi dir="ltr">{path || project.name}</bdi></b>
      {editor && path && !directory && <button className="square" title={openIn(editor, language)} aria-label={openIn(editor, language)}
        onClick={() => { openEditor(project, editor, path).catch(() => setView(null)); }}><Icon name={editor === "files" ? "open" : "code"} /></button>}
      {markdown && !edit && view?.kind === "text" && <button className="square" title={raw ? t.formatted : t.source} aria-label={raw ? t.formatted : t.source}
        aria-pressed={!raw} onClick={() => showRaw(!raw)}><Icon name="note" /></button>}
      {!edit && view?.kind === "text" && fileEdit(view.text).possible && <button className="square" title={t.edit} aria-label={t.edit}
        onClick={() => { setQuery(""); setEdit({ before: view.text, text: fileEdit(view.text).text }); }}><Icon name="edit" /></button>}
      {!edit && <button className="square" title={t.refresh} aria-label={t.refresh}
        onClick={() => { select(undefined); setPage(0); setRetry(retry + 1); }}><Icon name="refresh" /></button>}
    </div>
    {directory && <div className="file-query">
      <input type="search" maxLength={128} placeholder={t.search} aria-label={t.search}
        value={query} onChange={e => { setQuery(e.target.value); setView(undefined); }} />
      <label><input type="checkbox" checked={hidden} onChange={e => { setHidden(e.target.checked); setView(undefined); }} />{t.hidden}</label>
    </div>}
    {edit && <>
      <textarea className="file-edit" autoFocus spellCheck={false} dir="ltr" aria-label={path} value={edit.text} readOnly={saving}
        onChange={event => change({ ...edit, text: event.target.value })}
        onKeyDown={event => {
          if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "s") {
            event.preventDefault();
            void save();
          } else if (event.key === "Escape" && !shortcutOf(event)) {
            event.stopPropagation();
            leave();
          }
        }} />
      {problem && <div className="file-problem" role="alert">{t[problem]}
        {problem === "stale" && <button onClick={leave}>{t.reload}</button>}</div>}
      <div className="file-bar file-foot">
        <small className="truncate">{edit.text !== fileEdit(edit.before).text ? t.unsaved : ""}</small>
        <button className="secondary" disabled={saving} onClick={leave}>{t.cancel}</button>
        <button className="primary" disabled={saving || edit.text === fileEdit(edit.before).text} title="Ctrl S" onClick={() => void save()}>{t.save}</button>
      </div>
    </>}
    <div className="file-scroll" ref={list} hidden={!!edit}>
      {view === undefined && <p role="status">{t.loading}</p>}
      {view === null && <p role="alert">{t.error}</p>}
      {view?.kind === "list" && <>
        {view.limited && <p>{t.limited}</p>}
        {!view.entries.length && <p>{t.empty}</p>}
        {view.entries.map(item => <button className="file-entry" key={item.path} title={item.path}
          onClick={() => navigate(item.path, item.directory, item.line)}>
          <Icon name={item.directory ? "folder" : "file"} />
          <span className="truncate">{path ? item.path.slice(path.length + 1) : item.path}</span>
          {item.line && <small>{item.line}</small>}
        </button>)}
      </>}
      {view?.kind === "text" && markdown && !raw ? <div className="file-markdown"><Markdown body={view.text} language={language} /></div>
        : view?.kind === "text" && <div className="source-lines">
        {lines.slice(page * pageSize, (page + 1) * pageSize).map((line, index) => {
          const n = page * pageSize + index + 1;
          return <div key={n}>
            <button title={t.select} aria-label={t.line + " " + n} aria-pressed={n >= start && n <= end}
              onClick={e => select([e.shiftKey && range ? range[0] : n, n])}>{n}</button>
            <code>{line}</code>
          </div>;
        })}
      </div>}
      {(view?.kind === "binary" || view?.kind === "large") && <p>{t[view.kind]}</p>}
    </div>
    {!edit && view?.kind === "text" && <div className="file-bar file-foot">
      {lines.length > pageSize && !(markdown && !raw) && <>
        <button className="square" disabled={!page} title={t.previous} aria-label={t.previous} onClick={() => setPage(page - 1)}><Icon name="left" /></button>
        <button className="square" disabled={(page + 1) * pageSize >= lines.length} aria-label={t.next} title={t.next} onClick={() => setPage(page + 1)}><Icon name="right" /></button>
      </>}
      <small className="truncate" title={location}>{location}</small>
      {attach && <button className="add-location" onClick={() => attach(location)}><Icon name="add" />{t.add}</button>}
    </div>}
  </section>;
}
