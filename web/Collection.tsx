import { useState } from "react";
import { FolderField } from "./Dialogs";
import { workspaceCopy } from "./workspaceCopy";
import { post } from "./workspaceApi";
import type { Language } from "./language";

type Source = { name: string; source: string; display: string; description: string; exists: boolean };
export function Collection({ language, refresh }: { language: Language; refresh: () => void }) {
  const tr = language === "tr";
  const [folder, setFolder] = useState("");
  const [query, search] = useState("");
  const [mode, show] = useState<"folder" | "list">();
  const [sources, list] = useState<Source[]>([]);
  const [checked, select] = useState<Source[]>([]);
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  function reset(next?: "folder" | "list") {
    show(next); list([]); select([]); search(""); fail(false);
  }
  async function load(path?: string) {
    reset(path ? "folder" : "list");
    wait(true);
    try {
      const items = await post<Source[]>("collection", path ? { type: "inspect", path } : { type: "discover" });
      list(items);
      if (path) select(items);
    } catch { fail(true); }
    finally { wait(false); }
  }
  async function add() {
    wait(true);
    fail(false);
    try {
      for (const { name, source, exists } of checked) {
        if (exists && !confirm(name + (tr ? " ortak koleksiyonda değiştirilsin mi?" : " — replace the shared copy?"))) continue;
        await post("collection", { type: "copy", name, source, replace: exists });
      }
      reset();
    } catch { fail(true); }
    finally { refresh(); wait(false); }
  }
  const shown = sources.filter(s => [s.name, s.description, s.source].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="collection">
    <h4>{tr ? "Ortak koleksiyon" : "Shared collection"}</h4>
    <p>{tr ? "Skill’ler destek dosyalarıyla kopyalanır. Asılları değişmez." : "Skills are copied with their support files. Originals stay untouched."}</p>
    <button className="secondary" type="button" disabled={busy} onClick={() => reset("folder")}>{tr ? "Klasör seç" : "Choose folder"}</button>
    <button className="secondary" type="button" disabled={busy} onClick={() => load()}>{tr ? "Bu bilgisayardan al" : "Take from this computer"}</button>
    {mode && <fieldset disabled={busy}>
      {mode === "folder" ? <>
        <FolderField text={{ ...workspaceCopy[language], folder: tr ? "Skill klasörü" : "Skill folder" }} required id="skill-folder" value={folder} set={value => { reset("folder"); setFolder(value); }} />
        <button className="secondary" type="button" disabled={!folder} onClick={() => load(folder)}>{tr ? "Kontrol et" : "Inspect"}</button>
      </> : <input type="search" aria-label={tr ? "Kaynak ara" : "Search sources"} placeholder={tr ? "Skill ara" : "Search skills"} value={query} onChange={e => search(e.target.value)} />}
      {busy ? <p role="status">{workspaceCopy[language].loading}</p> : !failed && mode === "list" && !shown.length && <p>{tr ? "Skill bulunamadı." : "No skills found."}</p>}
      <div className="skill-sources">{shown.map(item => <label key={item.name + item.source}>
        <input type="checkbox" checked={checked.includes(item)} onChange={e => select(e.target.checked
          ? [...checked.filter(s => s.name !== item.name), item] : checked.filter(s => s !== item))} />
        <span><b>{item.name}</b>{item.exists && (tr ? " · Mevcut" : " · Installed")}<small>{item.description}</small><code title={item.source}>{item.display}</code></span>
      </label>)}</div>
      {failed && <p role="alert">{tr ? "Kaynağı ve SKILL.md dosyasını kontrol et. Sınır 512 öğe ve 16 MB. Paket içindeki bağlantılar desteklenmiyor." : "Check the source and SKILL.md. Limit 512 entries and 16 MB. Nested links are unsupported."}</p>}
      <button className="primary" type="button" disabled={!checked.length} onClick={add}>{tr ? "Kopyala" : "Copy"} ({checked.length})</button>
      <button className="secondary" type="button" onClick={() => reset()}>{tr ? "İptal" : "Cancel"}</button>
    </fieldset>}
  </section>;
}
