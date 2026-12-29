import { useEffect, useState } from "react";
import type { Language } from "./language";
import { post, type Project } from "./workspaceApi";

const copy = {
  en: { folder: "Working folder", shared: "Project folder", create: "New Git worktree", base: "Local base branch",
    branch: "New branch", note: "Starts from the last commit. Uncommitted edits stay in the original folder.",
    existing: "Existing worktrees", reuse: "This conversation will share the files in this folder." },
  tr: { folder: "Çalışma klasörü", shared: "Proje klasörü", create: "Yeni Git worktree", base: "Yerel başlangıç branch’i",
    branch: "Yeni branch", note: "Son commit’ten başlar. Commit edilmemiş değişiklikler ilk klasörde kalır.",
    existing: "Mevcut worktree’ler", reuse: "Bu sohbet seçili klasördeki dosyaları paylaşacak." },
};

type Options = { parent: string; branches: string[]; current: string | null; folders: string[] };

export function checkout(form: FormData) {
  const folder = form.get("checkout");
  if (folder === "new") return { kind: "new" as const, base: String(form.get("base")), branch: String(form.get("branch")).trim() };
  if (folder) return { kind: "existing" as const, folder: String(folder) };
}

export function Worktree({ project, language, showFolder }: { showFolder?: boolean; project: Project; language: Language }) {
  const t = copy[language];
  const [options, setOptions] = useState<Options>();
  const [choice, choose] = useState("");
  const [branch, change] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    post<Options>("worktrees", { project: project.id, folder: project.folder }, controller.signal)
      .then(setOptions).catch(() => setOptions(undefined));
    return () => controller.abort();
  }, [project.id, project.folder]);
  if (!options || (!options.branches.length && !options.folders.length)) return showFolder ? <small title={project.folder}>{t.shared}</small> : null;
  const separator = options.parent.includes("\\") ? "\\" : "/";
  return <>
    <label htmlFor="checkout">{t.folder}</label>
    <select id="checkout" name="checkout" value={choice} onChange={e => choose(e.target.value)}>
      <option value="">{t.shared}</option>
      {!!options.branches.length && <option value="new">{t.create}</option>}
      {!!options.folders.length && <optgroup label={t.existing}>
        {options.folders.map(path => <option key={path} value={path}>{path}</option>)}
      </optgroup>}
    </select>
    {choice === "new" ? <>
      <label htmlFor="base">{t.base}</label>
      <select id="base" name="base" defaultValue={options.current ?? options.branches[0]}>
        {options.branches.map(name => <option key={name}>{name}</option>)}
      </select>
      <label htmlFor="branch">{t.branch}</label>
      <input id="branch" name="branch" required maxLength={160} autoComplete="off" placeholder="feature/search"
        value={branch} onChange={e => change(e.target.value)} />
      <small className="checkout-path"><bdi dir="ltr">{options.parent}{separator}{branch.trim().replaceAll("/", separator) || "…"}</bdi></small>
      <small>{t.note}</small>
    </> : choice && <small>{t.reuse}</small>}
  </>;
}
