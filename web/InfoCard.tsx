import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { openEditor, post, type Project } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";

type Summary = { branch: string; divergence: string | null; changes: { path: string }[] };

export function InfoCard({ language, host, project, repository, editor, stamp, openGit }: {
  language: Language; host: ReactNode; project?: Project; repository: boolean; editor: boolean; stamp: string; openGit: () => void;
}) {
  const t = workspaceCopy[language];
  const [git, setGit] = useState<Summary | null>();
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  const id = repository ? project?.id : undefined;
  const folder = project?.folder;
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    post<Summary>("git", { project: id, chat: project?.chat, folder }, controller.signal).then(setGit)
      .catch(() => { if (!controller.signal.aborted) setGit(null); });
    return () => controller.abort();
  }, [id, folder, stamp]);

  return <section className="info-card" aria-label={t.info}>
    {host}
    {project && <button title={copied ? t.copied : t.copyFolder} onClick={() => {
      navigator.clipboard.writeText(project.folder).then(() => setCopied(true), () => setCopied(false));
    }} onBlur={() => setCopied(false)}>
      <Icon name="folder" /><span className="truncate folder-path"><bdi dir="ltr">{project.folder}</bdi></span>
      <Icon name={copied ? "check" : "copy"} />
    </button>}
    {project && editor && <button onClick={() => {
      openEditor(project).then(() => setFailed(false), () => setFailed(true));
    }}><Icon name="code" /><span className="truncate">{failed ? t.editorFailed : t.editor}</span></button>}
    {id && git && <>
      <div><Icon name="branch" /><span className="truncate" title={git.branch}>{git.branch}</span>
        {git.divergence && git.divergence !== "+0 -0" && <small>{git.divergence}</small>}</div>
      <button onClick={openGit}><Icon name="edit" /><span>{t.changes}</span><small>{new Set(git.changes.map(c => c.path)).size}</small></button>
    </>}
    {id && git === null && <div><Icon name="branch" /><small>{t.gitFailed}</small></div>}
  </section>;
}
