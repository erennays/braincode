import { useEffect, useState } from "react";
import { stepFocus } from "./ActionMenu";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { fold } from "./settingsIndex";
import { post, type Project } from "./workspaceApi";

type List = { local: string[]; remote: string[] };
const copy = {
  en: { find: "Find or name a branch", create: "Create #", none: "No matching branch.", failed: "Could not read the branches.", remote: "remote" },
  tr: { find: "Branch ara ya da yeni ad yaz", create: "# branch’ini oluştur", none: "Eşleşen branch yok.", failed: "Branch’ler okunamadı.", remote: "uzak" },
};

export function Branches({ project, language, current, busy, pick }: {
  project: Project; language: Language; current: string; busy: boolean; pick: (branch: string, create: boolean) => void;
}) {
  const t = copy[language];
  const [list, show] = useState<List | null>();
  const [query, search] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    post<List>("git", { project: project.id, chat: project.chat, folder: project.folder, branches: true }, controller.signal).then(show)
      .catch(() => { if (!controller.signal.aborted) show(null); });
    return () => controller.abort();
  }, []);
  const name = query.trim();
  const matches = (item: string) => fold(item).includes(fold(name));
  const local = list?.local.filter(matches) ?? [];
  const remote = list?.remote.filter(matches) ?? [];
  const fresh = !!list && !!name && !/\s/.test(name) && !list.local.includes(name);
  return <div className="branches" onKeyDown={event => stepFocus(event, event.currentTarget)}>
    <input type="search" autoFocus maxLength={160} value={query} placeholder={t.find} aria-label={t.find} onChange={event => search(event.target.value)} />
    <div>
      {list === null && <small role="alert">{t.failed}</small>}
      {local.slice(0, 60).map(item => <button key={item} disabled={busy || item === current} aria-current={item === current ? "true" : undefined}
        title={item} onClick={() => pick(item, false)}><span className="truncate">{item}</span>{item === current && <Icon name="check" />}</button>)}
      {remote.slice(0, 40).map(item => <button key={"r:" + item} disabled={busy} title={item} onClick={() => pick(item, false)}>
        <span className="truncate">{item}</span><small>{t.remote}</small></button>)}
      {list && !local.length && !remote.length && !fresh && <small>{t.none}</small>}
      {fresh && <button disabled={busy} onClick={() => pick(name, true)}><Icon name="add" /><span className="truncate">{t.create.replace("#", () => name)}</span></button>}
    </div>
  </div>;
}
