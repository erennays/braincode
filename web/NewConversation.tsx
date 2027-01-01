import { standalone } from "./standalone";
import { useEffect, useRef, useState } from "react";
import { Action as MenuAction, ActionMenu, ActionSlots } from "./ActionMenu";
import { accessHelp, agentCopy, agentNotice } from "./agentCopy";
import { accessLevels, knownModels, loadChoice, planSupported, providerCapabilities, resolveChoice, type Choice } from "./agents";
import { HeldFiles } from "./Attachments";
import { maxFiles, prepare } from "./fileData";
import { firstTitle, projectDrafts, type FirstDraft } from "./firstDraft";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { useMention } from "./Mention";
import { ModelMenu } from "./ModelMenu";
import { eligible, profileKey } from "./Profiles";
import { responsibility } from "./responsibility";
import { checkout, Worktree } from "./Worktree";
import { post, type Action, type AgentStatus, type Project } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";

export function NewConversation({ accounts, actions, projects, select, project, language, modifier, busy, start }: {
  accounts: () => void; actions: HTMLElement | null; projects: Project[]; select: (id: number) => void;
  project: Project; language: Language; modifier: string; busy: boolean;
  start: (action: Extract<Action, { title: string }>, choice: Choice) => Promise<boolean>;
}) {
  const tr = language === "tr";
  const t = workspaceCopy[language], a = agentCopy[language];
  const [draft, setDraft] = useState<FirstDraft>();
  const [agent, setAgent] = useState<AgentStatus>();
  const [choice, choose] = useState<Choice>(() => loadChoice(0) ?? { provider: "codex", model: null, access: "ask" });
  const [plus, setPlus] = useState<HTMLDivElement | null>(null);
  const [storageFailed, storage] = useState(false);
  const [error, fail] = useState("");
  const [reading, setReading] = useState(false);
  const submitting = useRef(false);
  const db = useRef<IDBDatabase>(undefined);
  const form = useRef<HTMLFormElement>(null);
  const local = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const goal = useRef<HTMLDialogElement>(null);
  const key = choice.profile ?? choice.provider;
  const models = knownModels(key);
  const model = models?.find(m => m.id === choice.model);
  const allowed = agent?.profiles?.some(p => profileKey(p) === key && eligible(p, project.id));
  const locked = busy || reading || !draft;
  const supported = planSupported(providerCapabilities(agent, choice.provider));
  const storageError = tr ? "Taslak bu cihazda saklanamadı." : "Could not save this draft on this device.";

  function scan() {
    post<AgentStatus>("agent", { type: "rescan", project: project.id, chat: 0 })
      .then(status => { setAgent(status); fail(""); })
      .catch(() => fail(tr ? "Ajanlar yüklenemedi. Tekrar dene." : "Could not load agents. Retry."));
  }
  useEffect(() => {
    scan();
    let disposed = false;
    projectDrafts().then(database => {
      if (disposed) return database.close();
      db.current = database;
      const tx = database.transaction("projects");
      const store = tx.objectStore("projects");
      const text = store.get(project.id);
      const files = store.get("files." + project.id);
      tx.oncomplete = () => {
        if (!disposed) setDraft({ id: crypto.randomUUID(), body: "", ...text.result, files: files.result ?? text.result?.files ?? [] });
      };
      tx.onabort = unsaved;
    }).catch(unsaved);
    // Blocked browser storage must not block the conversation itself.
    function unsaved() {
      if (disposed) return;
      storage(true);
      setDraft(current => current ?? { id: crypto.randomUUID(), body: "", files: [] });
    }
    return () => { disposed = true; db.current?.close(); };
  }, [project.id]);
  function edit(change: Partial<FirstDraft>) {
    if (!draft) return;
    const next = { ...draft, ...change };
    setDraft(next);
    if (!db.current) return;
    const tx = db.current.transaction("projects", "readwrite");
    const store = tx.objectStore("projects");
    // Keep large attachments out of the per-keystroke write.
    store.put({ id: next.id, body: next.body, objective: next.objective }, project.id);
    if (change.files) store.put(change.files, "files." + project.id);
    tx.onabort = () => storage(true);
  }
  async function attach(list: FileList) {
    if (!draft || locked) return;
    setReading(true);
    fail("");
    try {
      if (list.length + draft.files.length > maxFiles) throw Error("fileCount");
      const files = await Promise.all(Array.from(list, prepare));
      edit({ files: [...draft.files, ...files].map((file, key) => ({ ...file, key })) });
    } catch (cause) { fail(agentNotice(language, cause instanceof Error ? cause.message : "fileUnsupported")); }
    finally { setReading(false); }
  }
  const mention = useMention({ project: project.id, folder: project.folder, language, draft: draft?.body ?? "", enabled: project.id !== standalone && !!draft && !locked, edit: body => edit({ body }) });
  const title = firstTitle(draft?.body ?? "", draft?.files[0]?.name);
  return <section className="new-conversation">
    <h1>{project.id === standalone ? (tr ? "Ne yapalım?" : "What shall we do?") : tr ? project.name + " projesinde ne yapalım?" : "What shall we do in " + project.name + "?"}</h1>
    <form ref={form} onSubmit={async event => {
      event.preventDefault();
      const note = (event.nativeEvent as SubmitEvent).submitter === local.current;
      if (!draft || !title || locked || (note ? draft.files.length : !allowed) || submitting.current) return;
      submitting.current = true;
      const database = db.current;
      const action = { type: "newChat" as const, title, first: { ...draft, note }, checkout: checkout(new FormData(event.currentTarget)) };
      try {
        if (await start(action, choice) && database) {
          const store = database.transaction("projects", "readwrite").objectStore("projects");
          const saved = store.get(project.id);
          saved.onsuccess = () => {
            if (saved.result?.id !== draft.id || saved.result.body !== draft.body) return;
            store.delete(project.id);
            store.delete("files." + project.id);
          };
        }
      } finally { submitting.current = false; }
    }}>
      <div className="composer" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void attach(e.dataTransfer.files); }}>
        {!!draft?.files.length && <HeldFiles files={draft.files} language={language}
          remove={locked ? undefined : key => edit({ files: draft.files.filter(f => f.key !== key) })} />}
        {mention.menu}
        <textarea autoFocus ref={input} {...mention.input} onSelect={mention.select} onBlur={mention.leave} aria-label={t.message} placeholder={t.message} maxLength={120000}
          readOnly={locked} value={draft?.body ?? ""} onChange={e => { mention.change(); edit({ body: e.target.value }); }}
          onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); void attach(e.clipboardData.files); } }}
          onKeyDown={e => {
            if (mention.keyDown(e)) return;
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && (e.ctrlKey || e.metaKey || matchMedia("(pointer: fine)").matches)) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }} />
        <input hidden type="file" multiple ref={picker} onChange={e => { if (e.target.files) void attach(e.target.files); e.target.value = ""; }} />
        {storageFailed && <small role="alert">{storageError}</small>}
        {error && <button type="button" className="agent-notice" onClick={scan}>{error}</button>}
        {agent && !allowed && <small role="alert">{a.profileUnavailable}</small>}
        <div className="composer-controls">
          <ActionMenu label={tr ? "Ekle" : "Add"} slot={setPlus} />
          <ActionSlots value={{ plus, more: actions }}>
            <MenuAction>
              <button type="button" disabled={locked} onClick={() => picker.current?.click()}><Icon name="clip" />{a.attach}</button>
              <button type="button" disabled={locked || !supported} onClick={() => choose({ ...choice, plan: !choice.plan, access: "read" })}>
                <Icon name="note" />Plan {!supported && <small>Codex · Claude · Copilot</small>}</button>
              <button type="button" disabled={locked} onClick={() => {
                goal.current!.querySelector("textarea")!.value = draft?.objective ?? "";
                goal.current?.showModal();
              }}><Icon name="pin" />{tr ? "Hedef" : "Goal"}</button>
              <small>{tr ? "İlk mesajdan sonra" : "After the first message"}</small>
              <button type="button" disabled>{tr ? "Karşılaştır" : "Compare"}</button>
              <button type="button" disabled>Brain</button>
              <button type="button" disabled>{tr ? "Kayıtlı taslaklar" : "Saved drafts"}</button>
            </MenuAction>
            <MenuAction more>
              <button type="button" disabled={locked || !title || !!draft?.files.length}
                onClick={() => form.current?.requestSubmit(local.current!)}><Icon name="note" />{a.local}</button>
              {(!title || !!draft?.files.length) && <small>{tr ? "Ek olmadan metin yaz." : "Enter text without attachments."}</small>}
            </MenuAction>
          </ActionSlots>
          {choice.plan && <button className="mode-chip" type="button" onClick={() => choose({ ...choice, plan: false })}>Plan ×</button>}
          {draft?.objective && <button className="mode-chip" type="button" title={draft.objective}
            onClick={() => edit({ objective: undefined })}>{tr ? "Hedef" : "Goal"} ×</button>}
          <div className="submit-actions">
            <ModelMenu preview project={project.id} ownTree={false} child={false} language={language} menu={menu} agent={agent}
              choice={choice} model={model} effort={choice.effort ?? model?.defaultEffort}
              modelsOf={p => knownModels(p === choice.provider ? key : p)} waiting={false} locked={locked}
              fresh={false} modifier={modifier} pick={next => choose(resolveChoice(choice, next, providerCapabilities(agent, next.provider), false).choice)}
              accounts={accounts} rescan={scan} connect={() => {}} disconnect={() => {}} />
            <button className="send" aria-label={a.send} title={a.send} disabled={locked || !title || !allowed}><Icon name="up" /></button>
          </div>
        </div>
      </div>
      <button hidden type="submit" ref={local} />
      <div className="first-options">
        {(projects.length > 1 || project.id !== standalone) && <select value={project.id} aria-label={t.projectPicker} disabled={locked}
          onChange={event => select(Number(event.target.value))}>
          {!projects.some(p => p.id === standalone) && <option value={standalone}>{t.standalone}</option>}
          {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>}
        {project.id === standalone ? <small>{t.requiresProject}</small> : <Worktree project={project} language={language} showFolder />}
        <select aria-label={a.access} value={choice.access} title={accessHelp(language, choice.provider, choice.access)}
          disabled={locked || choice.plan} onChange={e => choose({ ...choice, access: e.target.value as Choice["access"] })}>
          {accessLevels.map(level => <option key={level} value={level}>{a.levels[level]}</option>)}
        </select>
      </div>
      <p className="responsibility">{responsibility[language].short}</p>
    </form>
    <dialog ref={goal}><form onSubmit={e => {
      e.preventDefault();
      edit({ objective: String(new FormData(e.currentTarget).get("goal")).trim() || undefined });
      goal.current?.close();
      input.current?.focus();
    }}>
      <label>{tr ? "Hedef" : "Goal"}<textarea name="goal" maxLength={2000} /></label>
      <button className="primary">{t.save}</button>
    </form></dialog>
  </section>;
}
