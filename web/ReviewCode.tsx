import { memo, useEffect, useState } from "react";
import { diffRows, SideDiff } from "./SideDiff";
import { readDevice, writeDevice } from "./device";
import { location } from "./inboxData";
import type { Commit, Target } from "./Review";
import { post } from "./workspaceApi";

type FileChange = { filename: string; previous_filename?: string; additions: number; deletions: number; sha: string; patch?: string };
type Query = ReturnType<typeof location> & { number: number; commit?: string };

export function patchLines(patch: string, ignore: boolean) {
  const lines = patch.split("\n");
  if (!ignore) return lines;
  const clean = (line: string) => line.slice(1).replace(/\s/g,"");
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith("-")) continue;
    let mid = i, end;
    while (lines[mid]?.startsWith("-")) mid++;
    end = mid;
    while (lines[end]?.startsWith("+")) end++;
    if (mid-i === end-mid && lines.slice(i,mid).every((line,j) => clean(line) === clean(lines[mid+j]))) {
      lines.splice(i,end-i,...lines.slice(mid,end).map(line => " " + line.slice(1)));
      i = mid-1;
    } else i = end-1;
  }
  return lines;
}

const Patch = memo(function Patch({ patch, side, ignore }: { patch: string; side: boolean; ignore: boolean }) {
  const lines = patchLines(patch,ignore);
  return side ? <SideDiff rows={diffRows(lines)} /> : <div className="git-patch">
    {lines.map((line,i) => <div key={i} data-kind={line[0]}>{line || " "}</div>)}
  </div>;
});

function FileBody({ file, query, index, tr, side, ignore }: {
  file: FileChange; query: Query; index: number; tr: boolean; side: boolean; ignore: boolean;
}) {
  const [patch, show] = useState(file.patch);
  const [info, report] = useState("");
  const [loading, wait] = useState(false);
  async function load() {
    wait(true);
    try {
      const input = { ...query, page:index+1, single:true };
      const [result] = await post<FileChange[]>("github/changes",input,undefined,22000);
      if (result.filename !== file.filename || result.sha !== file.sha) throw Error();
      if (result.patch) { show(result.patch); return; }
      const blob = await post<{ content:string; size:number }>("github/changes",{...input,blob:file.sha},undefined,22000);
      const bytes = Uint8Array.from(atob(blob.content.replace(/\s/g,"")),c => c.charCodeAt(0));
      report(blob.size + " B · " + (tr ? "Önizleme" : "Preview") + "\n" + (bytes.includes(0) ?
        [...bytes.slice(0,256)].map(b => b.toString(16).padStart(2,"0")).join(" ") : new TextDecoder().decode(bytes)));
    } catch { report(tr ? "Patch alınamadı. GitHub’da aç." : "Patch unavailable. Open on GitHub."); }
    finally { wait(false); }
  }
  if (info) return <pre>{info}</pre>;
  if (!patch) return <button disabled={loading} onClick={load}>{tr ? "Büyük veya ikili dosyayı yükle" : "Load large or binary file"}</button>;
  return <Patch patch={patch} side={side} ignore={ignore} />;
}

function Changes({ query, tr }: { query: Query; tr: boolean }) {
  const key = "viewed." + query.repo + "/" + query.number + "/" + (query.commit || "all");
  const [viewed, save] = useState<Record<string,string>>(() => (readDevice(key) as Record<string,string>) ?? {});
  const [files, set] = useState<FileChange[]>([]);
  const [error, fail] = useState(false);
  const [done, finish] = useState(false);
  const [open, expand] = useState<Set<string>>(new Set());
  const [side, split] = useState(false);
  const [wrap, fold] = useState(true);
  const [ignore, hide] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    async function list() {
      for (let page=1; ; page++) {
        const next = await post<FileChange[]>("github/changes",{ ...query,page,single:false },controller.signal,22000);
        if (controller.signal.aborted) return;
        set(old => [...old,...next]);
        if (next.length < 25 || page === 120) break;
      }
      finish(true);
    }
    void list().catch(() => { if (!controller.signal.aborted) fail(true); });
    return () => controller.abort();
  },[]);
  const viewedLabel = tr ? "İncelendi" : "Viewed";
  return <>
    <div className="review-tools">
      <button onClick={() => split(!side)}>{side ? tr ? "Yan yana" : "Side by side" : tr ? "Birleşik" : "Unified"}</button>
      <label><input type="checkbox" checked={ignore} onChange={() => hide(!ignore)} /> {tr ? "Boşlukları yok say" : "Ignore whitespace"}</label>
      <label><input type="checkbox" checked={wrap} onChange={() => fold(!wrap)} /> {tr ? "Satırları kaydır" : "Wrap lines"}</label>
      <button onClick={() => expand(new Set(open.size ? [] : files.map(f => f.filename)))}>{open.size ? tr ? "Tümünü daralt" : "Collapse all" : tr ? "Tümünü aç" : "Expand all"}</button>
    </div>
    <p>{viewedLabel} · {files.filter(f => viewed[f.filename] === f.sha).length}/{files.length}</p>
    {error ? <p role="alert">{tr ? "Dosyalar yüklenemedi." : "Could not load files."}</p> : !done && <p>GitHub…</p>}
    {files.map((file,index) => {
      const name = file.filename;
      const visible = open.has(name);
      return <section className="review-file" key={name}>
        <div className="review-tools">
          <button aria-expanded={visible} onClick={() => {
            const next = new Set(open);
            if (visible) next.delete(name); else next.add(name);
            expand(next);
          }}>{visible ? "▾" : "▸"} {file.previous_filename && file.previous_filename + " → "}{name} · +{file.additions} −{file.deletions}</button>
          <label><input type="checkbox" checked={viewed[name] === file.sha} onChange={e => {
            const next = { ...viewed,[name]: e.target.checked ? file.sha : "" };
            save(next); writeDevice(key,next);
          }} /> {viewedLabel}</label>
        </div>
        {visible && <div className="review-patch" data-lines={wrap ? "wrap" : "scroll"}>
          <FileBody {...{ file,query,index,tr,side,ignore }} />
        </div>}
      </section>;
    })}
  </>;
}

export function ReviewCode({ target, commits, tr }: { target: Target; commits: Commit[]; tr: boolean }) {
  const [commit, pick] = useState("");
  return <>
    <select className="review-commits" value={commit} onChange={e => pick(e.target.value)}>
      <option value="">{tr ? "Tüm commit’ler" : "All commits"}</option>
      {commits.map(c => <option value={c.oid} key={c.oid}>{c.oid.slice(0,8)} {c.messageHeadline}</option>)}
    </select>
    <Changes key={commit} query={{ ...location(target),number:target.number,commit:commit || undefined }} tr={tr} />
  </>;
}
