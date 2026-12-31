import { useEffect, useEffectEvent, useState } from "react";
import { GitTotals } from "./GitTotals";
import { CommitBox } from "./CommitBox";
import { readDevice, writeDevice } from "./device";
import { useGitActions } from "./gitActions";
import { diffRows, SideDiff } from "./SideDiff";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { post, type Project } from "./workspaceApi";
import "./git.css";

type Change = { path: string; status: string; staged: boolean };
type Commit = { id: string; subject: string };
type Summary = { lines?: [number, number]; branch: string; upstream: string | null; divergence: string | null; remote: string | null; changes: Change[]; history: Commit[] };
type Result = Summary | { patch: string } | { error: string };

const copy = {
  en: {
    changes: "Changes", history: "History", clean: "Working tree clean.", empty: "No commits yet.",
    staged: "Staged", working: "Working tree", ignore: "Ignore whitespace", filter: "Filter files",
    filterHistory: "Find a commit", back: "Back", refresh: "Refresh", loading: "Loading…",
    failed: "Could not read this repository. Check that Git is installed and the project is accessible.",
    large: "The Git output exceeds 1 MiB.", unavailable: "No text preview available.", none: "No matches.",
    noDiff: "No visible differences.", next: "Next", previous: "Previous", search: "Find lines", stage: "Stage", unstage: "Unstage", stageAll: "Stage all", beside: "Side by side", unstageAll: "Unstage all",
  },
  tr: {
    changes: "Değişiklikler", history: "Geçmiş", clean: "Bekleyen değişiklik yok.", empty: "Henüz commit yok.",
    staged: "Staged", working: "Çalışma dizini", ignore: "Diff’te boşlukları yok say", filter: "Dosyaları filtrele",
    filterHistory: "Commit ara", back: "Geri", refresh: "Yenile", loading: "Yükleniyor…",
    failed: "Repo okunamadı. Git’in kurulu olduğunu ve proje klasörüne erişimi kontrol et.",
    large: "Git çıktısı 1 MiB sınırını aşıyor.", unavailable: "Metin önizlemesi yok.", none: "Eşleşme yok.",
    noDiff: "Görüntülenecek diff yok.", next: "Sonraki", previous: "Önceki", search: "Satırlarda ara", stage: "Stage", unstage: "Unstage", stageAll: "Hepsini stage et", beside: "Yan yana göster", unstageAll: "Hepsini unstage et",
  },
};

export function GitPanel({ project, chat, language, changed, visible, request, handled }: {
  project: Project; chat?: number; language: Language; changed: () => void; visible: boolean;
  request?: { mode: "changes" | "commit" | "both" }; handled: () => void;
}) {
  const t = copy[language];
  const [mode, setMode] = useState("changes");
  const history = mode === "history";
  const [commit, selectCommit] = useState<Commit>();
  const [file, selectFile] = useState<Change>();
  const [ignoreSpace, ignore] = useState(false);
  const [result, show] = useState<Result>();
  const [beside, showBeside] = useState(() => readDevice("sideDiff") === true);
  const [query, search] = useState("");
  const [page, setPage] = useState(0);
  const [retry, refresh] = useState(0);
  const git = useGitActions(project, language, () => { refresh(n => n + 1); changed(); });
  const log = history && !commit;
  const untracked = file?.status === "?";
  const filter = log ? t.filterHistory : file ? t.search : t.filter;
  const limit = 400;
  function navigate(nextCommit?: Commit, nextFile?: Change) {
    show(undefined);
    selectCommit(nextCommit);
    selectFile(nextFile);
    search("");
    setPage(0);
  }

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    const base = { project: project.id, chat: project.chat, folder: project.folder, path: file?.path };
    const request = untracked
      ? post<{ kind: string; text: string }>("files", { ...base, hidden: false }, controller.signal)
        .then(data => data.kind === "text" ? { patch: data.text } : { error: "preview" })
      : post<Result>("git", { ...base, revision: commit?.id, staged: file?.staged, ignoreSpace }, controller.signal);
    request.then(data => { if (!controller.signal.aborted) show(data); })
      .catch(error => { if (!controller.signal.aborted) show({ error: error.message }); });
    return () => controller.abort();
  }, [project.folder, project.id, commit, file, ignoreSpace, retry, untracked, visible]);
  const [intent, setIntent] = useState<"commit" | "both">();
  const open = useEffectEvent(() => {
    if (!request) return;
    navigate();
    refresh(n => n + 1);
    setMode("changes");
    setIntent(request.mode === "changes" ? undefined : request.mode);
    handled();
  });
  useEffect(() => { if (request && visible) open(); }, [request, visible]);

  const needle = query.trim().toLowerCase();
  const matches = (text: string) => !needle || text.toLowerCase().includes(needle);
  const overview = result && "changes" in result ? result : undefined;
  const commits = log ? overview?.history.filter(c => matches(c.id + " " + c.subject)) ?? [] : [];
  const changes = !log ? overview?.changes.filter(c => matches(c.path)).sort((a, b) => Number(b.staged) - Number(a.staged)) ?? [] : [];
  const lines = result && "patch" in result && result.patch ? result.patch.split(/\r?\n/).filter(matches) : [];
  const rows = beside && !needle && !untracked && lines.length ? diffRows(lines) : undefined;
  const count = (rows ?? lines).length + changes.length + commits.length;
  const start = page * limit;
  const title = file?.path || commit?.subject || overview?.branch || project.name;

  return <section className="file-panel git-panel" aria-label="Git">
    <div className="file-bar">
      {file || commit ? <button className="square git-back" title={t.back} aria-label={t.back}
        onClick={() => navigate(file ? commit : undefined)}><Icon name="left" /></button> : <Icon name="branch" />}
      <b className="truncate" title={title}><bdi dir="ltr">{title}</bdi></b>
      {file && !commit && <small>{file.staged ? t.staged : t.working}</small>}
      {overview?.upstream && <small className="truncate" title={overview.upstream}>{overview.upstream} {overview.divergence}</small>}
      {file && !untracked && <button className="square side-toggle-diff" title={t.beside} aria-label={t.beside} aria-pressed={beside}
        onClick={() => { showBeside(!beside); writeDevice("sideDiff", !beside); setPage(0); }}><Icon name="split" /></button>}
      <button className="square git-refresh" title={t.refresh} aria-label={t.refresh}
        onClick={() => { show(undefined); setPage(0); refresh(retry + 1); }}><Icon name="refresh" /></button>
    </div>
    {!file && !commit && <div className="modes">
      {(["changes", "history"] as const).map(value => <button key={value} aria-pressed={mode === value}
        onClick={() => { setMode(value); search(""); setPage(0); }}>
        {t[value]} {overview && overview[value].length}
      </button>)}
      {!history && overview && <GitTotals summary={overview} language={language} />}
    </div>}
    <div className="file-query">
      <input type="search" aria-label={filter} placeholder={filter} value={query} maxLength={128}
        onChange={event => { search(event.target.value); setPage(0); }} />
      {file && !untracked && <label><input type="checkbox" checked={ignoreSpace}
        onChange={event => { show(undefined); setPage(0); ignore(event.target.checked); }} />{t.ignore}</label>}
    </div>
    <div className="file-scroll" key={JSON.stringify([page, query, history, commit?.id, file?.path])}>
      {!result ? <p role="status">{t.loading}</p> : "error" in result
        ? <p role="alert">{result.error === "gitLimit" ? t.large : result.error === "preview" ? t.unavailable : t.failed}</p>
        : !count && <p>{query ? t.none : log ? t.empty : file || commit ? t.noDiff : t.clean}</p>}
      {commits.map(item => <button key={item.id} className="file-entry git-commit" title={item.subject} onClick={() => navigate(item)}>
        <code>{item.id.slice(0, 8)}</code><span className="truncate">{item.subject}</span>
      </button>)}
      {[true, false].map(staged => {
        const group = changes.slice(start, start + limit).filter(item => item.staged === staged);
        return group.length > 0 && <div key={String(staged)}>
          <small>{commit ? commit.id.slice(0, 8) : staged ? t.staged : t.working}
            {!commit && <button disabled={git.busy} onClick={() => git.act({ type: staged ? "unstage" : "stage" })}>{staged ? t.unstageAll : t.stageAll}</button>}</small>
          {group.map(item => <div key={item.path} className="git-row">
            <button className="file-entry git-change" title={item.path} onClick={() => navigate(commit, item)}>
              <code>{item.status}</code><bdi className="truncate" dir="ltr">{item.path}</bdi>
            </button>
            {!commit && <button className="square" disabled={git.busy} title={staged ? t.unstage : t.stage}
              aria-label={(staged ? t.unstage : t.stage) + " " + item.path}
              onClick={() => git.act({ type: staged ? "unstage" : "stage", path: item.path })}><Icon name={staged ? "minus" : "add"} /></button>}
          </div>)}
        </div>;
      })}
      {rows ? <SideDiff rows={rows.slice(start, start + limit)} /> : lines.length > 0 && <div className="git-patch">
        {lines.slice(start, start + limit).map((line, i) => <div key={i} data-kind={untracked ? "new" : line[0]}>{line || " "}</div>)}
      </div>}
    </div>
    {!log && !file && !commit && overview && <CommitBox {...git} language={language} project={project.id} chat={chat} folder={project.folder} intent={intent} focused={() => setIntent(undefined)}
      staged={new Set(overview.changes.filter(c => c.staged).map(c => c.path)).size}
      paths={[...new Set(overview.changes.map(c => c.path))]}
      conflicts={overview.changes.some(c => c.status === "U")}
      ahead={Number(overview.divergence?.match(/^\+(\d+)/)?.[1] ?? 0)}
      publish={!overview.upstream && !!overview.remote && overview.history.length > 0} />}
    {count > limit && <div className="file-bar file-foot">
      <small>{start + 1}–{Math.min(start + limit, count)} / {count}</small>
      <button disabled={!page} onClick={() => setPage(page - 1)}>{t.previous}</button>
      <button disabled={start + limit >= count} onClick={() => setPage(page + 1)}>{t.next}</button>
    </div>}
  </section>;
}
