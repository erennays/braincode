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

type Summary = { branch: string; upstream: string | null; divergence: string | null; changes: { path: string; status: string }[]; lines?: [number, number] };

export function InfoCard({ language, host, project, repository, editors, editor, chooseEditor, stamp, openGit, changed, commands, start, edit, inbox }: {
  language: Language; host: ReactNode; inbox: ReactNode; project?: Project; repository: boolean; stamp: string; openGit: (commit: boolean) => void;
  editors: string[]; editor?: string; chooseEditor: (id: string) => void; changed: () => void;
  commands: ProjectAction[]; start: (action: ProjectAction) => void; edit: (action?: ProjectAction) => void;
}) {
  const t = workspaceCopy[language];
  const [git, setGit] = useState<Summary | null>();
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const [menu, open] = useState<"editors" | "branches">();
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
  }, [id, folder, stamp, again]);

  const [ahead, behind] = (git?.divergence?.match(/\d+/g) ?? [0, 0]).map(Number);
  const count = git ? new Set(git.changes.map(c => c.path)).size : 0;
  const created = git ? git.changes.filter(c => c.status === "?").length : 0;
  function launch(name: string) {
    if (!project) return;
    open(undefined);
    openEditor(project, name).then(() => setFailed(false), () => setFailed(true));
  }
  return <section className="info-card" aria-label={t.info}>
    {host}
    {project && <button title={copied ? t.copied : t.copyFolder} onClick={() => {
      navigator.clipboard.writeText(project.folder).then(() => setCopied(true), () => setCopied(false));
    }} onBlur={() => setCopied(false)}>
      <Icon name="folder" /><span className="truncate folder-path"><bdi dir="ltr">{project.folder}</bdi></span>
      <Icon name={copied ? "check" : "copy"} />
    </button>}
    {project && editor && <div className="card-split">
      <button onClick={() => launch(editor)}><Icon name={editor === "files" ? "open" : "code"} />
        <span className="truncate">{failed ? t.editorFailed.replace("#", editorName(editor, language)) : openIn(editor, language)}</span></button>
      {editors.length > 1 && <button className="square" title={t.otherEditor} aria-label={t.otherEditor} aria-expanded={menu === "editors"}
        onClick={() => open(menu === "editors" ? undefined : "editors")}><Icon name="down" /></button>}
    </div>}
    {menu === "editors" && <div className="branches"><div>
      {editors.filter(name => name !== editor).map(name => <button key={name} onClick={() => { chooseEditor(name); launch(name); }}>
        <span className="truncate">{editorName(name, language)}</span></button>)}
    </div></div>}
    {project && commands.map(item => <div key={item.id} className="card-split action-row">
      <button title={item.command} onClick={() => start(item)}><Icon name={actionIcon(item.icon)} /><span className="truncate">{item.name}</span></button>
      <button className="square" title={t.edit + " · " + item.name} aria-label={t.edit + " · " + item.name} onClick={() => edit(item)}><Icon name="edit" /></button>
    </div>)}
    {project?.id === standalone && <small>{t.requiresProject}</small>}
    {project && project.id !== standalone && commands.length < 20 && <button className="add-action" onClick={() => edit()}><Icon name="add" /><span className="truncate">{t.addAction}</span></button>}
    {id && project && git && <>
      <div className="card-split">
        <button title={git.branch} aria-expanded={menu === "branches"} onClick={() => open(menu === "branches" ? undefined : "branches")}>
          <Icon name="branch" /><span className="truncate">{git.branch}</span><Icon name="down" /></button>
        {git.upstream && <button className="square" disabled={actions.busy} title={t.pull} aria-label={t.pull} onClick={() => void actions.act({ type: "pull" })}>
          <Icon name="download" />{behind > 0 && <small>{behind}</small>}</button>}
        {ahead > 0 && <button className="square" disabled={actions.busy} title={t.push} aria-label={t.push} onClick={() => void actions.act({ type: "push" })}>
          <Icon name="up" /><small>{ahead}</small></button>}
      </div>
      {menu === "branches" && <Branches project={project} language={language} current={git.branch} busy={actions.busy}
        pick={async (branch, create) => { if (await actions.act({ type: "switch", branch, create })) open(undefined); }} />}
      {(actions.busy || actions.note) && <pre role={actions.note && !actions.note.ok ? "alert" : "status"} data-ok={actions.note?.ok}>
        {actions.busy ? t.gitBusy : actions.note?.text}</pre>}
      <button disabled={!count} onClick={() => openGit(true)}><Icon name="commit" />{t.commit}</button>
      <button onClick={() => openGit(false)} title={t.files + " · " + count}><Icon name="diff" /><span>{t.changes}</span>
        <small className="line-count">
          {git.lines && git.lines[0] + git.lines[1] > 0 && <><span data-kind="+">+{git.lines[0]}</span> <span data-kind="-">−{git.lines[1]}</span></>}
          {created > 0 && <span>{t.newFiles.replace("#", String(created))}</span>}
          {!created && !git.lines?.some(Boolean) && <span>{count}</span>}
        </small></button>
    </>}
    {id && git === null && <div><Icon name="branch" /><small>{t.gitFailed}</small></div>}
    {inbox}
  </section>;
}
