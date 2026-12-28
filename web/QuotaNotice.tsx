import { profileKey } from "./Profiles";
import { useRef, useState } from "react";
import { ProviderBadge } from "./Badge";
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
    selected: "seçildi", review: "Göndermeden önce görev devrini inceleyebilirsin.", plan: "Göndermeden önce oturumu ve planı kontrol et.",
  },
};

export function QuotaNotice({ request, agent, choice, model, language, disabled, pick, hasHistory, held }: {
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
  if (!current.reached && !current.near && !limited) {
    return switched === key ? <small role="status" className="quota-selected">
      {row(key)?.name ?? providerNames[choice.provider]} {t.selected}. {hasHistory && t.review}
    </small> : null;
  }
  return <div className="quota-notice" data-full={current.reached || limited}>
    <span role="status"><b>{row(key)?.name ?? providerNames[choice.provider]} · {current.reached ? t.reached : limited ? t.last : t.near}</b>
      {current.reached && held && <> · {t.held}</>}
      {!limited && current.near && current.remaining !== null && <> · {percent(current.remaining)} {t.remaining}</>}
      {current.resets && <> · {t.reset} {new Date(current.resets * 1000).toLocaleString(language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</>}
    </span>
    <button type="button" disabled={disabled} onClick={() => void inspect()}>{t.change}</button>
    <dialog ref={dialog} aria-label={t.change}>
      <h2>{t.change}</h2>
      <p>{t.hint} {choice.access === "edit" && t.access}</p>
      {[family,others].map((list,i) => !list.length ? null : <section key={i}>
        <h3>{i ? tr ? "Diğer sağlayıcılar · Elle seç" : "Other providers · Select manually"
          : tr ? "Aynı sağlayıcı" : "Same provider"}</h3>
        {list.map(item => <button type="button" key={item.profile} className="quota-option"
          aria-pressed={item.profile === selected?.profile} onClick={() => select(item)}>
          <ProviderBadge provider={item.provider} />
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
