import { useEffect, useRef, useState } from "react";
import type { Language } from "./language";
import { Icon } from "./Icon";
import { openEditor, post, type Project } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";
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
  },
  tr: {
    files: "Dosyalar", search: "Klasörde ad veya içerik ara", hidden: "Gizli klasörleri ve derleme çıktılarını göster",
    error: "Bu yol açılamadı.", back: "Üst klasör", refresh: "Yenile",
    empty: "Dosya bulunamadı.", limited: "Sonuçlar sınırlı. Daha küçük bir klasörde dene.",
    large: "Dosya 256 KiB önizleme sınırını aşıyor.", binary: "Bu dosya UTF-8 metni olarak görüntülenemiyor.",
    loading: "Yükleniyor…", add: "Taslağa ekle", line: "Satır", select: "Satır numarasını seç. Aralığı genişletmek için Shift ile tıkla.",
    previous: "Önceki satırlar", next: "Sonraki satırlar",
  },
};

type Props = { project: Project; language: Language; editor: boolean; visible: boolean; target?: { path: string }; attach?: (text: string) => void };

export function Files({ project, language, editor, visible, target, attach }: Props) {
  const t = copy[language];
  const [directory, setDirectory] = useState(true);
  const [path, setPath] = useState("");
  const [hidden, setHidden] = useState(false);
  const [query, setQuery] = useState("");
  const [retry, setRetry] = useState(0);
  const [range, select] = useState<[number, number]>();
  const [page, setPage] = useState(0);
  const [view, setView] = useState<View | null>();
  const list = useRef<HTMLDivElement>(null);
  const pageSize = 400;
  const start = range ? Math.min(...range) : 0;
  const end = range ? Math.max(...range) : 0;
  const location = path + (range ? ":" + start + (start === end ? "" : "-" + end) : "");

  function navigate(next: string, isFolder: boolean, line?: number | null) {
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
      {editor && path && !directory && <button className="square" title={workspaceCopy[language].editor} aria-label={workspaceCopy[language].editor}
        onClick={() => { openEditor(project, path).catch(() => setView(null)); }}><Icon name="code" /></button>}
      <button className="square" title={t.refresh} aria-label={t.refresh}
        onClick={() => { select(undefined); setPage(0); setRetry(retry + 1); }}><Icon name="refresh" /></button>
    </div>
    {directory && <div className="file-query">
      <input type="search" maxLength={128} placeholder={t.search} aria-label={t.search}
        value={query} onChange={e => { setQuery(e.target.value); setView(undefined); }} />
      <label><input type="checkbox" checked={hidden} onChange={e => { setHidden(e.target.checked); setView(undefined); }} />{t.hidden}</label>
    </div>}
    <div className="file-scroll" ref={list}>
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
      {view?.kind === "text" && <div className="source-lines">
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
    {view?.kind === "text" && <div className="file-bar file-foot">
      {lines.length > pageSize && <>
        <button className="square" disabled={!page} title={t.previous} aria-label={t.previous} onClick={() => setPage(page - 1)}><Icon name="left" /></button>
        <button className="square" disabled={(page + 1) * pageSize >= lines.length} aria-label={t.next} title={t.next} onClick={() => setPage(page + 1)}><Icon name="right" /></button>
      </>}
      <small className="truncate" title={location}>{location}</small>
      {attach && <button className="add-location" onClick={() => attach(location)}><Icon name="add" />{t.add}</button>}
    </div>}
  </section>;
}
