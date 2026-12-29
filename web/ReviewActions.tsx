import { useContext, useRef, useState } from "react";
import { Conversation } from "./useInbox";
import { readDevice, writeDevice } from "./device";
import { post } from "./workspaceApi";
import type { Detail, Target } from "./Review";

const actions = {
  comment:["Comment","Yorum yap"], review:["Review with comment","Yorumla incele"], approve:["Approve","Onayla"],
  changes:["Request changes","Değişiklik iste"], merge:["Merge","Birleştir"], close:["Close","Kapat"], reopen:["Reopen","Yeniden aç"],
  worktree:["Check out in a new worktree","Yeni worktree’de aç"], checkout:["Check out in project folder","Proje klasöründe aç"],
};
type Action = keyof typeof actions;
const failures: Record<string,string[]> = {
  dirtyWorktree:["Local changes. Use a new worktree.","Yerel değişiklikler var. Yeni worktree kullan."],
  running:["An agent is working here.","Bu klasörde bir ajan çalışıyor."],
  changedBranch:["The head commit changed. Refresh before continuing.","Son commit değişti. Devam etmeden yenile."],
  forbidden:["Merge blocked. Check branch rules, approvals and checks.","Birleştirme engellendi. Dal kurallarını, onayları ve kontrolleri incele."],
  ghRefused:["GitHub refused this. Check your access; you cannot review your own pull request.","GitHub bunu reddetti. Yetkini kontrol et; kendi PR’ını onaylayamazsın."],
  ghLogin:["Sign in with gh auth login.","gh auth login ile giriş yap."], ghMissing:["Install GitHub CLI (gh).","GitHub CLI (gh) kur."],
  ghRate:["GitHub rate limit reached. Try later.","GitHub istek sınırına ulaşıldı. Daha sonra dene."],
  stale:["The repository changed. Refresh.","Depo değişti. Yenile."],
  local:["Could not check out. Check Git access and the project folder.","Dal açılamadı. Git erişimini ve proje klasörünü kontrol et."],
  chat:["Could not open the conversation. Check the folder before continuing.","Sohbet açılamadı. Devam etmeden klasörü kontrol et."],
};
const blocked: Record<string,string[]> = {
  DIRTY:["Resolve conflicts first.","Önce çakışmaları çöz."], BEHIND:["Update the branch first.","Önce dalı güncelle."],
  DRAFT:["Mark ready for review first.","Önce incelemeye hazır olarak işaretle."],
  UNSTABLE:["Some checks failed or are still running.","Bazı kontroller başarısız ya da hâlâ sürüyor."],
  UNKNOWN:["GitHub is calculating mergeability. Refresh.","GitHub durumu hesaplıyor. Yenile."],
  BLOCKED:failures.forbidden,
};

export function ReviewActions({ target, data, tr, refresh }: { target: Target; data: Detail; tr: boolean; refresh: () => void }) {
  const context = useContext(Conversation)!;
  const { repo, number, issues } = target;
  const projects = context.projects.filter(p => target.projects.some(old => old.id === p.id));
  const [id, select] = useState(target.projects[0].id);
  const project = projects.find(p => p.id === id);
  const lang = tr ? 1 : 0;
  const title = (issues ? tr ? "Sorun" : "Issue" : "PR") + " #" + number;
  const draft = title + " · " + repo + "\nhttps://github.com/" + repo + (issues ? "/issues/" : "/pull/") + number;
  const key = "github." + repo.toLowerCase() + "/" + number;
  const [body, edit] = useState(() => String(readDevice(key + ".draft") ?? ""));
  const [action, choose] = useState<Action>(issues ? "comment" : "worktree");
  const [method, pick] = useState(data.methods[0] ?? "");
  const [busy, wait] = useState(false);
  const [error, fail] = useState("");
  const [uncertain, warn] = useState(!!readDevice(key + ".sending"));
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const [again, confirm] = useState(false);
  const local = action === "worktree" || action === "checkout";
  const text = ["comment","review","approve","changes"].includes(action);
  const merge = action === "merge";
  const reason = data.isDraft ? "DRAFT" : data.mergeStateStatus || "UNKNOWN";
  const blockedBy = !["CLEAN","HAS_HOOKS"].includes(reason) ? (blocked[reason] ?? blocked.BLOCKED)[lang] :
    !method ? tr ? "İzin verilen yöntem yok." : "No allowed method." : "";
  const options: Action[] = ["comment"];
  if (!issues) {
    options.push("worktree","checkout");
    if (data.state === "OPEN") options.push("review","approve","changes","merge");
  }
  if (data.state !== "MERGED") options.push(data.state === "OPEN" ? "close" : "reopen");
  function change(value: string) { edit(value); writeDevice(key + ".draft",value); }
  async function send() {
    if (!project || lock.current || readDevice(key + ".sending")) { warn(true); return; }
    lock.current = true; wait(true); fail("");
    const request = crypto.randomUUID();
    writeDevice(key + ".sending",request);
    try {
      const result = await post<{ uncertain?: boolean; folder?: string }>("github/action",{
        project:project.id, folder:project.folder, repo, number, issues, action, id:request,
        body:text ? body : "", head:data.headRefOid, method, confirmed:true, again,
      },undefined,local ? 145000 : 38000);
      if (result.uncertain) { warn(true); return; }
      writeDevice(key + ".sending",null);
      if (local) {
        if (!await context.start(project.id,title,draft,result.folder)) fail(failures.chat[lang] + " " + (result.folder ?? project.folder));
      } else {
        if (text && readDevice(key + ".draft") === body) change("");
        refresh();
      }
    } catch (e) {
      const code = (e as Error).message;
      if (Object.hasOwn(failures,code) || (local && ["git","worktree","folder"].includes(code))) {
        writeDevice(key + ".sending",null);
        fail((failures[code] ?? failures.local)[lang]);
      } else warn(true);
    } finally { lock.current = false; wait(false); }
  }
  if (!project) return <p>{failures.stale[lang]}</p>;
  if (uncertain) return <div role="alert">{tr ? "Sonuç belirsiz. İşlem tekrarlanmadı. Devam etmeden durumu kontrol et." :
    "Result uncertain. Nothing was retried. Check the current state before continuing."}
    <button className="secondary" onClick={() => { writeDevice(key + ".sending",null); refresh(); }}>{tr ? "Yenile" : "Refresh"}</button></div>;
  return <div className="review-actions">
    {projects.length > 1 && <select value={id} onChange={e => select(Number(e.target.value))}>
      {projects.map(p => <option value={p.id} key={p.id}>{p.name} · {p.folder}</option>)}
    </select>}
    <button disabled={busy} className="secondary discuss" onClick={async () => {
      wait(true); if (!await context.start(project.id,title,draft)) fail(failures.chat[lang]); wait(false);
    }}>{tr ? "Ajanla konuş" : "Discuss with an agent"}</button>
    <details>
      <summary>{tr ? "İşlemler" : "Actions"}</summary>
      <fieldset disabled={busy}>
        <select value={action} aria-label={tr ? "İşlem" : "Action"} onChange={e => { choose(e.target.value as Action); fail(""); }}>
          {options.map(a => <option key={a} value={a}>{actions[a][lang]}</option>)}
        </select>
        {merge && <select value={method} onChange={e => pick(e.target.value)}>{data.methods.map(m => <option key={m}>{m}</option>)}</select>}
        {merge && blockedBy && <p>{blockedBy}</p>}
        {text && <textarea rows={4} maxLength={65536} value={body} onChange={e => change(e.target.value)} placeholder={tr ? "Yorum" : "Comment"} />}
        <button className="secondary preview-action" disabled={(text && action !== "approve" && !body.trim()) || (merge && !!blockedBy)}
          onClick={() => { confirm(false); dialog.current?.showModal(); }}>{tr ? "Önizle" : "Preview"}</button>
      </fieldset>
    </details>
    {busy && <p role="status">{tr ? "İşlem sürüyor…" : "Working…"}</p>}
    {error && <p role="alert">{error}</p>}
    <dialog ref={dialog} onKeyDown={e => e.stopPropagation()}>
      <h3>{again ? tr ? "Birleştirmeyi onaylıyor musun?" : "Confirm merge?" : actions[action][lang]}</h3>
      <p>{repo} · {title}</p>
      {local && <p>{project.name} · {project.folder}</p>}
      {!issues && !["comment","close","reopen"].includes(action) && <code>{data.headRefOid}</code>}
      {merge && <p>{method}</p>}
      {text && <pre>{body}</pre>}
      <div className="review-tools">
        <button autoFocus onClick={() => dialog.current?.close()}>{tr ? "İptal" : "Cancel"}</button>
        <button className="primary" disabled={busy} onClick={() => {
          if (merge && !again) { confirm(true); dialog.current?.querySelector("button")?.focus(); return; }
          dialog.current?.close(); void send();
        }}>{merge && !again ? tr ? "Devam" : "Continue" : actions[action][lang]}</button>
      </div>
    </dialog>
  </div>;
}
