import { standalone } from "./standalone";
import { useState } from "react";
import type { Action, Chat, Project } from "./workspaceApi";
import type { Language } from "./language";
import { workspaceCopy } from "./workspaceCopy";

const copy = {
  en: { pin: "Pin", unpin: "Unpin", exempt: "Exclude from automatic completion", include: "Use default completion",
    hint: "Excluded conversations stay on the list even when automatic completion is on in Sidebar settings.", apply: "Apply", action: "Action", done: "Updated" },
  tr: { pin: "Sabitle", unpin: "Sabitlemeyi kaldır", exempt: "Otomatik tamamlamadan hariç tut", include: "Varsayılan tamamlamayı kullan",
    hint: "Kenar çubuğu ayarlarında otomatik tamamlama açık olsa da hariç tutulan sohbetler listede kalır.", apply: "Uygula", action: "İşlem", done: "Güncellenen" },
};
export type Batch = (items: Chat[], action: Action) => Promise<Map<number, string>>;

export function eligible(chats: Chat[], kind: string, destination?: number) {
  return chats.filter(c => {
    switch (kind) {
      case "move": return !c.parent && !c.running && !c.linked && c.project !== destination;
      case "archive": return !c.running;
      case "pin": return !c.pinned;
      case "unpin": return c.pinned;
      case "exempt": return !c.exempt;
      case "include": return c.exempt;
      default: return false;
    }
  });
}

export function Bulk({ language, items, projects, apply, select }: {
  language: Language; items: Chat[]; projects: Project[]; apply: Batch; select: (ids: number[]) => void;
}) {
  const t = workspaceCopy[language], b = copy[language];
  const [kind, choose] = useState("pin");
  const [destination, setDestination] = useState<number>();
  const [keep, setKeep] = useState(true);
  const [result, report] = useState<string[]>();
  const sources = new Set(items.map(c => c.project));
  const targets = projects.filter(p => p.id !== standalone && (sources.size !== 1 || !sources.has(p.id)));
  const target = targets.find(p => p.id === destination) ?? targets[0];
  const applicable = eligible(items, kind, target?.id);
  const folders = new Map(projects.map(p => [p.id, p.folder]));
  const same = applicable.every(c => (c.folder ?? folders.get(c.project)) === target?.folder);
  async function submit() {
    const action: Action = kind === "move" ? { type: "moveChat", destination: target.id, bulk: true, keep: !sources.has(standalone) && !same && keep }
      : kind === "archive" ? { type: "archiveChat", value: true }
      : kind === "pin" || kind === "unpin" ? { type: "pinChat", value: kind === "pin" }
      : { type: "completionException", value: kind === "exempt" };
    const errors = await apply(applicable, action);
    select([...errors.keys()]);
    report([b.done + " · " + (applicable.length - errors.size), ...applicable.filter(c => errors.has(c.id))
      .map(c => c.title + " — " + errors.get(c.id))]);
  }
  return <div className="bulk">
    <select aria-label={b.action} value={kind} onChange={e => { choose(e.target.value); report(undefined); }}>
      {Object.entries({ pin: b.pin, unpin: b.unpin, move: t.moveChat, archive: t.archive, exempt: b.exempt, include: b.include })
        .map(([id, name]) => <option key={id} value={id} disabled={id === "move" && projects.length < 2}>{name}</option>)}
    </select>
    {kind === "move" && items.length > 0 && target && <div>
      <select aria-label={t.projectPicker} value={target.id} onChange={e => { setDestination(Number(e.target.value)); setKeep(true); }}>
        {targets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      {!applicable.length ? null : sources.has(standalone) ? <small>{t.useTarget} · {target.folder}</small> : same ? <small>{t.same}</small> : <>
        <label><input type="radio" checked={keep} onChange={() => setKeep(true)} />{t.keep}</label>
        <label><input type="radio" checked={!keep} onChange={() => setKeep(false)} />{t.useTarget}</label>
        <small>{target.folder}</small>
      </>}
      <small>{t.noFiles}</small>
    </div>}
    {(kind === "include" || kind === "exempt") && <small>{b.hint}</small>}
    <button className="primary" disabled={!applicable.length || (kind === "move" && !target)} onClick={submit}>
      {b.apply} · {applicable.length}/{items.length}
    </button>
    <div role="status">{result?.map((line, i) => <small key={i}>{line}</small>)}</div>
  </div>;
}
