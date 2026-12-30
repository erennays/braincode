import { profileKey } from "./Profiles";
import { ReviewDialog, handoffText, sensitive } from "./Handoff";
import { agentRequest, type Snapshot, type Attachment } from "./workspaceApi";
import { useEffect, useRef, useState } from "react";
import { ProviderLogo } from "./Logo";
import { providerNames, type Choice } from "./agents";
import type { Language } from "./language";
import { alternatives, quota, useQuotaTime } from "./quota";
import type { AgentAction, AgentStatus, Alternative } from "./workspaceApi";

const copy = {
  en: {
    held: "Draft not sent", near: "Low allowance", reached: "Limit reached", last: "Last request hit a limit", reset: "Resets",
    remaining: "remaining", change: "Switch agent", unknown: "Allowance unknown", cancel: "Cancel",
    hint: "Session isolation is unverified. Billing may change. Your draft stays here. Queued messages stay with their original agent. Nothing is sent or retried.",
    access: "Edits will require approval.", none: "No other configured agent available.",
    selected: "selected", review: "Review the handoff before sending.", plan: "Check sign-in and plan before sending.",
  },
  tr: {
    held: "Taslak gönderilmedi", near: "Kota azalıyor", reached: "Kota doldu", last: "Son istek kota sınırına ulaştı", reset: "Yenilenme",
    remaining: "kaldı", change: "Ajan değiştir", unknown: "Kota bilinmiyor", cancel: "Vazgeç",
    hint: "Oturum ayrılığı doğrulanmadı. Ücretlendirme değişebilir. Taslağın korunacak. Kuyruktaki mesajlar ilk ajanda kalacak. Hiçbir istek gönderilmeyecek veya tekrarlanmayacak.",
    access: "Düzenlemeler için onay istenecek.", none: "Kullanılabilir başka bir ajan bulunamadı.",
    selected: "seçildi", review: "Göndermeden önce handoff’u inceleyebilirsin.", plan: "Göndermeden önce oturumu ve planı kontrol et.",
  },
};

export function QuotaNotice({ request, agent, choice, model, language, disabled, pick, hasHistory, held, state, continuation }: {
  state: Snapshot; continuation?: {body:string; files:Attachment[]; draft_version?:number};
  request: (action: AgentAction) => Promise<AgentStatus | undefined>; agent: AgentStatus; choice: Choice; model: string | null; language: Language;
  disabled: boolean; pick: (choice: Choice) => void; hasHistory: boolean; held: boolean;
}) {
  const t = copy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const tr = language === "tr";
  const key = choice.profile ?? choice.provider;
  const [inspection, show] = useState<AgentStatus>();
  const [selected, select] = useState<Alternative>();
  const [switched, acknowledge] = useState<string>();
  const now = useQuotaTime(agent.limits);
  const row = (id: string) => agent.profiles?.find(p => profileKey(p) === id);
  const current = quota(agent.limits, choice.provider, model, now, row(key)?.quota);
  const limited = agent.error === "quota" && agent.profile === key;
  const full = current.reached || limited || (state.messages.at(-1)?.status === "quota" && agent.queue[0]?.profile === key);
  const [offer, setOffer] = useState<AgentStatus>();
  const [connecting, setConnecting] = useState(false);
  const [failed, fail] = useState("");
  const review = useRef<HTMLDialogElement>(null);
  const [summary, edit] = useState("");
  const available = full && !!continuation;
  useEffect(() => {
    setOffer(undefined);
    if (!available) return;
    let active = true;
    void agentRequest(state, {type:"inspect",profile:key,model}).then(result => {
      if (active) setOffer(result);
    }).catch(() => {});
    return () => { active = false; };
  }, [available, state.chat, state.revision, key, model, agent.selection_version, agent.queue.length]);
  const plan = !!choice.plan || !!agent.queue[0]?.plan;
  const target = suggested(offer?.alternatives ?? [],plan);
  const name = target && (row(target.profile)?.name ?? providerNames[target.provider]);
  const label = tr ? name + " ile devam et" : "Continue with " + name;
  const unsafe = agent.queue.length ? agent.queue.some(r => sensitive(r.body)) : sensitive(continuation?.body ?? "");
  async function proceed(reviewed?: string) {
    if (!offer || !target || !continuation || connecting) return;
    const text = reviewed ?? handoffText(state.messages);
    if (unsafe || sensitive(text) || (reviewed === undefined && text.includes("[redacted]"))) {
      edit(text);
      review.current?.showModal();
      return;
    }
    fail("");
    setConnecting(true);
    const result = await request({type:"continueQuota",profile:key,previous:offer.selected ?? undefined,
      continuation:{target,expected:offer.selection_version,model,access:choice.access,plan,summary:text,
        queue:agent.queue.map(r=>r.id), ...(!agent.queue.length ? continuation : {})}});
    if (!result) fail(tr ? name + " ile devam edilemedi." : "Could not continue with " + name + ".");
    setConnecting(false);
  }
  const {family, others} = alternatives(inspection?.alternatives ?? []);
  async function inspect() {
    const result = await request({type:"inspect", profile:key, model});
    if (!result) return;
    show(result);
    select(alternatives(result.alternatives).family[0]);
    dialog.current?.showModal();
  }
  async function change() {
    if (!selected || !inspection) return;
    const result = await request({type:"selectFallback", profile:key, model, target:selected,
      previous:inspection.selected ?? undefined, expected:inspection.selection_version});
    dialog.current?.close();
    if (result?.selected !== selected.profile) return;
    acknowledge(selected.profile);
    pick({provider:selected.provider, profile:selected.profile, model:selected.model,
      access:choice.access === "read" ? "read" : "ask", reviewModel:true});
  }
  const percent = (v: number) => new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1 }).format(v / 100);
  if (!full && !current.near) {
    return switched === key ? <small role="status" className="quota-selected">
      {row(key)?.name ?? providerNames[choice.provider]} {t.selected}. {hasHistory && t.review}
    </small> : null;
  }
  return <div className="quota-notice" data-full={full}>
    <span role="status"><b>{row(key)?.name ?? providerNames[choice.provider]} · {current.reached ? t.reached : full ? t.last : t.near}</b>
      {current.reached && held && <> · {t.held}</>}
      {!limited && current.near && current.remaining !== null && <> · {percent(current.remaining)} {t.remaining}</>}
      {current.resets && <> · {t.reset} {new Date(current.resets * 1000).toLocaleString(language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</>}
    </span>
    {available && target && <>
      <p>{tr ? `Sohbet özeti ${name} ajanına gönderilir. Bu ajanın kotası veya ücretlendirmesi geçerlidir. Düzenlemeler onay gerektirir. Taşınacak mesaj: ${agent.queue.length}.`
        : `A summary goes to ${name}. Its allowance or billing applies. Edits require approval. Waiting messages to move: ${agent.queue.length}.`}
        {target.remaining === null && " " + t.unknown}</p>
      <button className="primary" type="button" disabled={disabled || connecting} onClick={() => void proceed()}>
        {connecting ? tr ? "Bağlanıyor…" : "Connecting…" : label}</button>
      <div className="handoff"><ReviewDialog dialog={review} language={language} provider={target.provider} text={summary}
        edit={edit} clear={() => edit("")} disabled={disabled || unsafe} accept={() => void proceed(summary)} label={label}>
        {unsafe && <p role="alert">{tr ? "Önce taslaktaki veya kuyruktaki gizli bilgileri kaldır." : "Remove sensitive information from the draft or queue first."}</p>}
      </ReviewDialog></div>
    </>}
    {failed && <small role="alert">{failed}</small>}
    <button type="button" disabled={disabled} onClick={() => void inspect()}>{t.change}</button>
    <dialog ref={dialog} aria-label={t.change}>
      <h2>{t.change}</h2>
      <p>{t.hint} {choice.access === "edit" && t.access}</p>
      {[family,others].map((list,i) => !list.length ? null : <section key={i}>
        <h3>{i ? tr ? "Diğer sağlayıcılar · Elle seç" : "Other providers · Select manually"
          : tr ? "Aynı sağlayıcı" : "Same provider"}</h3>
        {list.map(item => <button type="button" key={item.profile} className="quota-option"
          aria-pressed={item.profile === selected?.profile} onClick={() => select(item)}>
          <ProviderLogo provider={item.provider} />
          <span>{providerNames[item.provider]} · {row(item.profile)?.name}
            {item.preferred && (tr ? " · Yedek" : " · Preferred")}
            <small>{item.required ? tr ? "Model seçimi gerekli" : "Choose a model"
              : item.model ?? (item.verified ? tr ? "Varsayılan" : "Default" : tr ? "Model bilinmiyor" : "Model unknown")}
              {!item.verified && (tr ? " · Bağlanınca kontrol et" : " · Verify on connection")}</small>
          </span>
          <small>{item.remaining === null ? t.unknown : percent(item.remaining) + " " + t.remaining}</small>
        </button>)}
      </section>)}
      <p>{family.length || others.length ? t.plan : t.none}</p>
      <div className="form-buttons">
        <button type="button" onClick={() => dialog.current?.close()}>{t.cancel}</button>
        <button type="button" className="primary" disabled={!selected || disabled} onClick={() => void change()}>{t.change}</button>
      </div>
    </dialog>
  </div>;
}

export function suggested(options: Alternative[], plan: boolean) {
  return options.filter(o => !o.required && (!plan || ["claude","codex","copilot"].includes(o.provider)))
    .sort((a,b) => Number(a.remaining === null) - Number(b.remaining === null)
      || Number(b.preferred) - Number(a.preferred) || Number(b.same) - Number(a.same)
      || (b.remaining ?? 0) - (a.remaining ?? 0))[0];
}
