import { eligible, listProfiles, profileKey, type Profile } from "./Profiles";
import { useEffect, useEffectEvent, useState } from "react";
import { accessHelp, agentCopy, agentNotice } from "./agentCopy";
import { accessLevels, knownModels, loadChoice, providerNames } from "./agents";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { dayNames, describe, everyDay, localTime, schedules, type Plan, type Schedule, type ScheduleAction } from "./schedule";
import type { Access, Chat, Project } from "./workspaceApi";
import "./automation.css";

const copy = {
  en: {
    hint: "Send a message to an agent once or on chosen days. BrainCode must be open at that time. A missed message is only marked, never sent later.",
    add: "New scheduled message", empty: "No scheduled messages yet", name: "Name", body: "Message", project: "Project",
    target: "Conversation", fresh: "New conversation each time",
    chatHint: "An idle agent disconnects after 15 minutes. A later run then starts without the earlier messages.",
    repeat: "Repeat", once: "Once", days: "On chosen days", every: "Every day", when: "Date and time", time: "Time", active: "Active",
    model: "Model", askHint: "The run waits for your answer for up to 30 minutes.",
    save: "Save", cancel: "Cancel", edit: "Edit", pause: "Pause", resume: "Resume", run: "Run now", remove: "Delete",
    confirm: "Delete this scheduled message? Its conversations will stay.", next: "Next", paused: "Paused", ended: "Date passed",
    open: "Open conversation", recent: "Recent runs", loading: "Loading…",
    errors: { invalid: "Check the fields. The date must be in the future and at least one day selected.",
      stale: "This entry or its conversation changed. The list has been refreshed.", running: "The previous run is still active.",
      folder: "Project folder unavailable.", other: "Could not complete the operation. Try again." },
    status: { starting: "Starting", running: "Running", waiting: "Waiting for you", complete: "Done", missed: "Missed", removed: "Message removed",
      busy: "Not sent, the agent was busy", session: "Not sent, the conversation was connected with other agent settings",
      archived: "Not sent, the project or conversation is archived", folder: "Not sent, folder unavailable",
      quotaReached: "Not sent, usage limit reached", cancelled: "Stopped" },
  },
  tr: {
    hint: "Ajana bir kez veya seçtiğin günlerde mesaj gönder. O saatte BrainCode açık olmalı. Kaçırılan mesaj yalnızca işaretlenir, sonradan gönderilmez.",
    add: "Yeni zamanlanmış mesaj", empty: "Henüz zamanlanmış mesaj yok", name: "Ad", body: "Mesaj", project: "Proje",
    target: "Sohbet", fresh: "Her seferinde yeni sohbet",
    chatHint: "Boşta kalan ajanın bağlantısı 15 dakika sonra kapanır. Daha sonraki çalışma önceki mesajları bilmeden başlar.",
    repeat: "Tekrar", once: "Bir kez", days: "Seçili günlerde", every: "Her gün", when: "Tarih ve saat", time: "Saat", active: "Etkin",
    model: "Model", askHint: "Çalışma en fazla 30 dakika yanıtını bekler.",
    save: "Kaydet", cancel: "Vazgeç", edit: "Düzenle", pause: "Duraklat", resume: "Devam ettir", run: "Şimdi çalıştır", remove: "Sil",
    confirm: "Bu zamanlanmış mesaj silinsin mi? Sohbetleri kalacak.", next: "Sıradaki", paused: "Duraklatıldı", ended: "Tarihi geçti",
    open: "Sohbeti aç", recent: "Son çalışmalar", loading: "Yükleniyor…",
    errors: { invalid: "Alanları kontrol et. Tarih gelecekte olmalı ve en az bir gün seçilmeli.",
      stale: "Bu kayıt veya sohbeti değişmiş. Liste yenilendi.", running: "Önceki çalışma hâlâ sürüyor.",
      folder: "Proje klasörüne erişilemiyor.", other: "İşlem tamamlanamadı. Tekrar dene." },
    status: { starting: "Başlıyor", running: "Çalışıyor", waiting: "Seni bekliyor", complete: "Bitti", missed: "Kaçırıldı", removed: "Mesaj silinmiş",
      busy: "Gönderilmedi, ajan meşguldü", session: "Gönderilmedi, sohbet başka ajan ayarlarıyla bağlıydı",
      archived: "Gönderilmedi, proje veya sohbet arşivde", folder: "Gönderilmedi, klasöre erişilemedi",
      quotaReached: "Gönderilmedi, kullanım sınırı doldu", cancelled: "Durduruldu" },
  },
};

type Props = {
  language: Language; projects: Project[]; chats: Chat[]; current: { project?: number; chat?: number };
  open: (project: number, chat: number) => void; visible: boolean;
};

export function Automation({ language, projects, chats, current, open, visible }: Props) {
  const t = copy[language];
  const [profiles, setProfiles] = useState<Profile[]>([]);
  useEffect(() => { void listProfiles().then(setProfiles).catch(() => setError(t.errors.other)); }, []);
  const [list, setList] = useState<Schedule[]>();
  const [editing, edit] = useState<Schedule | Plan>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function act(action: ScheduleAction) {
    setBusy(true);
    setError(undefined);
    try {
      setList(await schedules(action));
      edit(undefined);
    } catch (cause) {
      const key = cause instanceof Error ? cause.message : "";
      setError(key === "forbidden" || key === "profileUnavailable" ? agentNotice(language, key) : t.errors[key as keyof typeof t.errors] ?? t.errors.other);
      if (key === "stale") {
        edit(undefined);
        setList(await schedules({ type: "list" }).catch(() => list));
      }
    } finally { setBusy(false); }
  }
  const poll = useEffectEvent(async (signal: AbortSignal) => {
    if (busy || document.hidden || !visible) return;
    try {
      const next = await schedules({ type: "list" }, signal);
      if (!signal.aborted) setList(next);
    } catch { if (!signal.aborted && !list) setError(t.errors.other); }
  });
  useEffect(() => {
    const controller = new AbortController();
    void poll(controller.signal);
    const timer = setInterval(() => void poll(controller.signal), 3000);
    return () => { controller.abort(); clearInterval(timer); };
  }, []);

  function create() {
    const project = projects.find(p => p.id === current.project) ?? projects[0];
    const choice = current.chat ? loadChoice(current.chat) : undefined;
    const start = new Date();
    start.setHours(start.getHours() + 1, 0, 0, 0);
    edit({ name: "", project: project.id, chat: null, body: "", profile: choice?.profile, provider: choice?.provider ?? "claude", model: choice?.model ?? null,
      access: "read", days: 0, time: localTime(start), enabled: true });
  }
  const when = (at: number) => new Date(at * 1000).toLocaleString(language, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const problem = error && <p className="problem" role="alert">{error}</p>;

  if (editing) return <>
    {problem}
    <PlanForm profiles={profiles} initial={editing} language={language} projects={projects} chats={chats} busy={busy} cancel={() => { setError(undefined); edit(undefined); }}
      save={plan => {

        void act({ type: "save", entry: "id" in editing ? [editing.id, editing.version] : null, plan });
      }} />
  </>;
  return <div className="automation">
    <p>{t.hint}</p>
    {problem}
    <button type="button" className="primary" disabled={busy || !projects.length} onClick={create}><Icon name="add" />{t.add}</button>
    {!list && !error && <p role="status">{t.loading}</p>}
    {list && !list.length && <p>{t.empty}</p>}
    {list?.map(item => {
      const entry: [number, number] = [item.id, item.version];
      const chat = chats.find(c => c.id === item.chat);
      const ended = !item.days && new Date(item.time).getTime() <= Date.now();
      return <article key={item.id} aria-label={item.name}>
        <div className="row"><b className="truncate">{item.name}</b>
          <small>{item.next ? t.next + ": " + when(item.next) : ended ? t.ended : t.paused}</small></div>
        <small>{[describe(item.days, item.time, language, t.every), projects.find(p => p.id === item.project)?.name,
          item.chat ? chat?.title : t.fresh, profiles.find(p => profileKey(p) === item.profile)?.name ?? (language === "tr" ? "Profil kullanılamıyor" : "Profile unavailable"), agentCopy[language].levels[item.access]].filter(Boolean).join(" · ")}</small>
        {!!item.runs.length && <ul aria-label={t.recent}>{item.runs.map(run => <li key={run.id} data-status={run.status}>
          <time>{when(run.created)}</time>
          <span>{t.status[run.status as keyof typeof t.status] ?? agentNotice(language, run.status)}</span>
          {run.chat && <button type="button" onClick={() => open(item.project, run.chat!)}>{t.open}</button>}
        </li>)}</ul>}
        <div className="actions">
          <button type="button" disabled={busy || !profiles.some(p => profileKey(p) === item.profile && eligible(p,item.project))} onClick={() => void act({ type: "run", entry })}>{t.run}</button>
          {(item.enabled || !ended) && <button type="button" disabled={busy}
            onClick={() => void act({ type: "enable", entry, value: !item.enabled })}>{item.enabled ? t.pause : t.resume}</button>}
          <button type="button" disabled={busy} onClick={() => { setError(undefined); edit(item); }}>{t.edit}</button>
          <button type="button" disabled={busy} onClick={() => { if (confirm(t.confirm)) void act({ type: "remove", entry }); }}>{t.remove}</button>
        </div>
      </article>;
    })}
  </div>;
}

function PlanForm({ profiles, initial, language, projects, chats, busy, save, cancel }: {
  profiles: Profile[]; initial: Schedule | Plan; language: Language; projects: Project[]; chats: Chat[]; busy: boolean;
  save: (plan: Plan) => void; cancel: () => void;
}) {
  const t = copy[language];
  const a = agentCopy[language];
  const [plan, set] = useState<Plan>(() => ({
    name: initial.name, project: initial.project, chat: initial.chat, body: initial.body, provider: initial.provider, profile:initial.profile ?? initial.provider,
    model: initial.model, access: initial.access, days: initial.days, time: initial.time,
    // Editing a finished one-time entry normally means scheduling it again.
    enabled: initial.enabled || !initial.days,
  }));
  const [first] = useState(plan);
  const change = (next: Partial<Plan>) => set({ ...plan, ...next });
  const models = knownModels(plan.profile ?? plan.provider) ?? [];
  const known = models.some(m => m.id === plan.model);
  const targets = chats.filter(c => c.project === plan.project && !c.parent);
  const help = accessHelp(language, plan.provider, plan.access);
  return <form className="automation-form" data-draft={plan !== first} onSubmit={event => { event.preventDefault(); save(plan); }}>
    <label htmlFor="plan-name">{t.name}</label>
    <input id="plan-name" required maxLength={100} value={plan.name} onChange={e => change({ name: e.target.value })} />
    <label htmlFor="plan-body">{t.body}</label>
    <textarea id="plan-body" required maxLength={120000} value={plan.body} onChange={e => change({ body: e.target.value })} />
    <div className="fields">
      <label>{t.repeat}<select value={plan.days ? "days" : "once"} onChange={e => {
        const clock = plan.time.slice(-5);
        if (e.target.value === "days") change({ days: everyDay, time: clock });
        else {
          const date = new Date();
          const [hour, minute] = clock.split(":").map(Number);
          date.setHours(hour, minute, 0, 0);
          if (date.getTime() <= Date.now()) date.setDate(date.getDate() + 1);
          change({ days: 0, time: localTime(date) });
        }
      }}><option value="once">{t.once}</option><option value="days">{t.days}</option></select></label>
      <label>{plan.days ? t.time : t.when}<input key={plan.days ? "time" : "date"} required type={plan.days ? "time" : "datetime-local"} value={plan.time}
        onChange={e => change({ time: e.target.value })} /></label>
    </div>
    {!!plan.days && <div className="weekdays" role="group" aria-label={t.days}>{dayNames(language).map(({ day, name }) =>
      <button key={day} type="button" aria-pressed={!!(plan.days >> day & 1)} disabled={plan.days === 1 << day}
        onClick={() => change({ days: plan.days ^ 1 << day })}>{name}</button>)}</div>}
    <div className="fields">
      <label>{t.project}<select value={plan.project} onChange={e => change({ project: Number(e.target.value), chat: null })}>
        {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
      <label>{t.target}<select value={plan.chat ?? ""} onChange={e => change({ chat: e.target.value ? Number(e.target.value) : null })}>
        <option value="">{t.fresh}</option>{targets.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>
      <label>{a.agent}<select required value={profiles.some(p => eligible(p,plan.project) && profileKey(p) === plan.profile) ? plan.profile : ""} onChange={e => {
          const p = profiles.find(row => profileKey(row) === e.target.value);
          if (p) change({ provider:p.provider, profile:profileKey(p), model:null, access:"read" });
        }}>
        <option value="" disabled>{language === "tr" ? "Profil seç" : "Choose profile"}</option>
        {profiles.filter(p => eligible(p,plan.project)).map(p => <option key={p.id} value={profileKey(p)}>{providerNames[p.provider]} · {p.name}</option>)}</select></label>
      <label>{t.model}<select value={plan.model ?? ""} onChange={e => change({ model: e.target.value || null })}>
        <option value="">{a.defaultModel}</option>
        {plan.model && !known && <option value={plan.model}>{plan.model}</option>}
        {models.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <label>{a.access}<select value={plan.access} onChange={e => change({ access: e.target.value as Access })}>
        {accessLevels.map(level => <option key={level} value={level}>{a.levels[level]}</option>)}</select></label>
    </div>
    <small>{help} {plan.access !== "read" && t.askHint} {plan.provider === "antigravity" ? a.cliRules : plan.provider === "acp" ? a.limits : a.readerLimits}</small>
    {plan.chat && <small>{t.chatHint}</small>}
    <small>{plan.provider === "acp" || plan.provider === "antigravity" ? a.trust : a.readerTrust}</small>
    <label className="sharing"><input type="checkbox" checked={plan.enabled} onChange={e => change({ enabled: e.target.checked })} />{t.active}</label>
    <div className="form-buttons"><button type="button" onClick={cancel}>{t.cancel}</button>
      <button className="primary" disabled={busy}>{t.save}</button></div>
  </form>;
}
