import { Servers } from "./Servers";
import { CardMenu } from "./CardMenu";
import { GitTotals, type Comparison } from "./GitTotals";
import { keysOf } from "./shortcuts";
import { standalone } from "./standalone";
import { useEffect, useState, type ReactNode } from "react";
import { Branches } from "./Branches";
import { editorName, openIn } from "./editors";
import { useGitActions } from "./gitActions";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { actionIcon } from "./ProjectActions";
import { openEditor, post, type Project, type ProjectAction } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";

type Summary = Comparison & { remote: string | null; detached: boolean; github?: string; branch: string; upstream: string | null; divergence: string | null; changes: { path: string; status: string }[] };

export function InfoCard({ language, host, project, repository, editors, editor, chooseEditor, stamp, openGit, changed, commands, start, edit, inbox, cardSlot, createPull }: {
  cardSlot: (node: HTMLElement | null) => void; createPull: (repo: string) => void;
  language: Language; host: ReactNode; inbox: ReactNode; project?: Project; repository: boolean; stamp: string; openGit: (commit: boolean | "both") => void;
  editors: string[]; editor?: string; chooseEditor: (id: string) => void; changed: () => void;
  commands: ProjectAction[]; start: (action: ProjectAction) => void; edit: (action?: ProjectAction) => void;
}) {
  const t = workspaceCopy[language];
  const [git, setGit] = useState<Summary | null>();
  const tr = language === "tr";
  const actionLabel = tr ? "Eylemler" : "Actions";
  const [failed, setFailed] = useState<string>();
  const [again, refresh] = useState(0);
  const actions = useGitActions(project, language, () => { refresh(n => n + 1); changed(); });
  const id = repository ? project?.id : undefined;
  const folder = project?.folder;
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    post<Summary>("git", { project: id, chat: project?.chat, folder }, controller.signal).then(setGit)
      .catch(() => { if (!controller.signal.aborted) setGit(null); });
    return () => controller.abort();
  }, [id, project?.chat, folder, stamp, again]);

  const [ahead, behind] = (git?.divergence?.match(/\d+/g) ?? [0, 0]).map(Number);
  const commitReason = actions.busy ? t.gitBusy : !git?.changes.length ? (tr ? "Değişiklik yok" : "No changes")
    : git.changes.some(c => c.status === "U") ? (tr ? "Önce conflict’leri çöz" : "Resolve conflicts first") : "";
  const remoteReason = actions.busy ? t.gitBusy : git?.detached ? (tr ? "Branch seç" : "Select a branch")
    : !git?.remote ? (tr ? "Uzak repo yok" : "No remote") : "";
  const pushReason = remoteReason || (!git?.history.length || (git.upstream && !ahead) ? (tr ? "Push edilecek commit yok" : "Nothing to push") : "");
  const prReason = remoteReason || (!git?.github ? (tr ? "GitHub origin yok" : "No GitHub origin")
    : !git.history.length || ahead ? (tr ? "Önce push yap" : "Push first") : "");
  function option(label: string, reason: string, run: () => void) {
    return <button disabled={!!reason} title={reason || label} onClick={run}>{label}{reason && <small className="truncate">{reason}</small>}</button>;
  }
  function launch(name: string) {
    if (project) openEditor(project, name).then(() => setFailed(undefined), () => setFailed(name));
  }
  return <section className="info-card" aria-label={t.info}>
    <div className="card-split">{host}
      {project && <button className="square" title={project.folder} aria-label={t.open} disabled={!editors.includes("files")}
        onClick={() => launch("files")}><Icon name="folder" /></button>}
    </div>
    {project && editor && <div className="card-split">
      <button onClick={() => launch(editor)}><Icon name={editor === "files" ? "open" : "code"} />
        <span className="truncate">{openIn(editor, language)}</span></button>
      <CardMenu label={t.otherEditor}>
        {editors.map(name => <button key={name} aria-current={editor === name || undefined} onClick={() => { chooseEditor(name); launch(name); }}>
          <Icon name={name === "files" ? "folder" : "code"} /><span className="truncate">{editorName(name, language)}</span>
          {name === editor && <><Icon name="check" /><small>{keysOf("editor")}</small></>}</button>)}
      </CardMenu>
    </div>}
    {failed && <small role="alert">{t.editorFailed.replace("#", editorName(failed, language))}</small>}
    {project && <div className="card-split">
      <CardMenu label={actionLabel} main={<><Icon name="build" />{actionLabel}</>}>
        {commands.map(item => <div key={item.id} className="card-split">
          <button title={item.command} onClick={() => start(item)}><Icon name={actionIcon(item.icon)} /><span className="truncate">{item.name}</span></button>
          <button className="square" title={t.edit + " · " + item.name} aria-label={t.edit + " · " + item.name} onClick={() => edit(item)}><Icon name="edit" /></button>
        </div>)}
        {project.id === standalone ? <small>{t.requiresProject}</small> : commands.length < 20 &&
          <button onClick={() => edit()}><Icon name="add" />{t.addAction}</button>}
      </CardMenu>
    </div>}
    {id && project && git && <>
      <hr />
      <div className="card-split">
        <CardMenu label={git.branch} main={<><Icon name="branch" /><span className="truncate">{git.branch}</span></>}>
          <Branches project={project} language={language} current={git.branch} busy={actions.busy}
            pick={(branch, create) => void actions.act({ type: "switch", branch, create })} />
          <hr />
          {git.upstream && <button disabled={actions.busy} onClick={() => void actions.act({ type: "pull" })}><Icon name="download" />{t.pull}<small>{behind}</small></button>}
          <button disabled={!!pushReason} title={pushReason} onClick={() => void actions.act({ type: "push" })}><Icon name="up" />{t.push}<small>{ahead}</small></button>
        </CardMenu>
      </div>
      {(actions.busy || actions.note) && <pre role={actions.note && !actions.note.ok ? "alert" : "status"} data-ok={actions.note?.ok}>
        {actions.busy ? t.gitBusy : actions.note?.text}</pre>}
      <div className="card-split">
        <button disabled={!!commitReason} title={commitReason} onClick={() => openGit(true)}><Icon name="commit" />{t.commit}</button>
        <CardMenu label={tr ? "Commit seçenekleri" : "Commit options"}>
          {option(t.commit, commitReason, () => openGit(true))}
          {option(tr ? "Commit ve push" : "Commit and push", commitReason || remoteReason, () => openGit("both"))}
          {option(t.push, pushReason, () => void actions.act({ type: "push" }))}
          {option(tr ? "Pull request oluştur" : "Create pull request", prReason, () => createPull(git.github!))}
        </CardMenu>
      </div>
      <button className="card-changes" onClick={() => openGit(false)}><Icon name="diff" /><span>{t.changes}</span>
        <GitTotals summary={git} language={language} /></button>
    </>}
    {id && git === null && <div><Icon name="branch" /><small>{t.gitFailed}</small></div>}
    {project && <Servers key={project.id} project={project} language={language} />}
    <section className="card-agents" ref={cardSlot} />
    <hr />
    {inbox}
  </section>;
}
