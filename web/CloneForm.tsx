import { useEffect, useState } from "react";
import { Download, explain, start, useDownload } from "./CloneStatus";
import { FolderField, type Run } from "./Dialogs";
import { post } from "./workspaceApi";
import type { workspaceCopy } from "./workspaceCopy";

export function CloneForm({ text, run, source }: { source?: string; text: typeof workspaceCopy.en; run: Run }) {
  const current = useDownload();
  const [options, set] = useState<{ root: string; repos: string[] | null }>();
  const [address, edit] = useState(current?.address ?? "");
  const [folder, choose] = useState(current?.folder);
  const [custom, rename] = useState(current?.name);
  const [error, fail] = useState("");
  const [busy, wait] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    post<NonNullable<typeof options>>("clone", { type: "options" }, controller.signal).then(set, () => fail("git"));
    return () => controller.abort();
  }, []);
  const parent = folder ?? options?.root ?? "";
  const name = custom ?? address.trim().replace(/\/+$/, "").split(/[/:]/).at(-1)?.replace(/\.git$/, "") ?? "";
  const path = parent.trim().replace(/[\\/]+$/, "") + (parent.includes("\\") ? "\\" : "/") + name.trim();
  return <form className="project-form" onSubmit={async e => {
    e.preventDefault();
    wait(true); fail("");
    try { await start({ address: address.trim(), folder: parent.trim(), name: name.trim() }); }
    catch (e) { fail((e as Error).message); }
    finally { wait(false); }
  }}>
    <label htmlFor="repo">{text.address}</label>
    <input id="repo" required autoComplete="off" list="repositories" placeholder={source === "url" ? "https://example.org/team/repo.git" : "owner/repo"}
      pattern={source === "github" ? "[A-Za-z0-9][A-Za-z0-9\\-]*/[A-Za-z0-9._\\-]+" : source === "url" ? "(https://|ssh://|git@).+" : undefined} value={address} onChange={e => { edit(e.target.value); fail(""); }} />
    <datalist id="repositories">{options?.repos?.map(repo => <option value={repo} key={repo} />)}</datalist>
    {options && !options.repos && <p>{text.noList}</p>}
    <FolderField id="clone-parent" text={{ ...text, folder: text.cloneInto }} value={parent} set={choose} required />
    <label htmlFor="clone-name">{text.name}</label>
    <input id="clone-name" required maxLength={100} value={name} onChange={e => rename(e.target.value)} />
    {parent && name && <small className="clone-path">{path}</small>}
    {error && <p role="alert">{explain(text, error)}</p>}
    <Download text={text} run={run} inline />
    {(!current || current.result) && <div className="form-buttons"><button className="primary" disabled={busy || !parent}>{text.cloneNow}</button></div>}
  </form>;
}
