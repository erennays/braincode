import { eligible, profileKey } from "./Profiles";
import { useEffect, useRef, useState } from "react";
import { ProviderBadge } from "./Badge";
import { providerNames, subagentSupported, type Choice } from "./agents";
import type { Language } from "./language";
import { alternatives, quota } from "./quota";
import type { AgentStatus, Provider } from "./workspaceApi";

const copy = {
  en: {
    held: "Draft not sent", near: "Low allowance", reached: "Limit reached", last: "Last request hit a limit", reset: "Resets",
    remaining: "remaining", change: "Switch agent", unknown: "Allowance unknown", cancel: "Cancel",
    hint: "Use the new agent’s default model. Your draft stays here. Queued messages stay with their original agent. Nothing is sent or retried.",
    access: "Edits will require approval.", none: "No other configured agent available.",
    selected: "selected", review: "Review the handoff before sending.", plan: "Check sign-in and plan before sending.",
  },
  tr: {
    held: "Taslak gönderilmedi", near: "Kota azalıyor", reached: "Kota doldu", last: "Son istek kota sınırına ulaştı", reset: "Yenilenme",
    remaining: "kaldı", change: "Ajan değiştir", unknown: "Kota bilinmiyor", cancel: "Vazgeç",
    hint: "Yeni ajanın varsayılan modeli seçilecek. Taslağın korunacak. Kuyruktaki mesajlar ilk ajanda kalacak. Hiçbir istek gönderilmeyecek veya tekrarlanmayacak.",
    access: "Düzenlemeler için onay istenecek.", none: "Kullanılabilir başka bir ajan bulunamadı.",
    selected: "seçildi", review: "Göndermeden önce görev devrini inceleyebilirsin.", plan: "Göndermeden önce oturumu ve planı kontrol et.",
  },
};

export function QuotaNotice({ project, child, agent, choice, model, language, disabled, pick, hasHistory, held }: {
  project: number; child: boolean; agent: AgentStatus; choice: Choice; model: string | null; language: Language;
  disabled: boolean; pick: (choice: Choice) => void; hasHistory: boolean; held: boolean;
}) {
  const t = copy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, select] = useState<Provider>();
  const [switched, acknowledge] = useState<Provider>();
  const [, tick] = useState(0);
  const now = Date.now() / 1000;
  const next = Math.min(...agent.limits.flatMap(w => w.resets && w.resets > now ? [w.resets] : []));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => tick(n => n + 1), Math.min(2147483647, Math.max(0, next * 1000 - Date.now()) + 50));
    return () => clearTimeout(timer);
  }, [next]);
  const current = quota(agent.limits, choice.provider, model, now, agent.profiles?.find(p => profileKey(p) === (choice.profile ?? choice.provider))?.quota);
  const limited = agent.error === "quota" && agent.profile === (choice.profile ?? choice.provider);
  const options = alternatives(agent, choice.provider, now).filter(o => (!child || subagentSupported(agent, o.provider)) && agent.profiles?.some(p => profileKey(p) === o.provider && eligible(p,project)));
  const selected = options.find(o => o.provider === target);
  const percent = (v: number) => new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1 }).format(v / 100);
  if (!current.reached && !current.near && !limited) {
    return switched === choice.provider ? <small role="status" className="quota-selected">
      {providerNames[switched]} {t.selected}. {hasHistory && t.review}
    </small> : null;
  }
  return <div className="quota-notice" data-full={current.reached || limited}>
    <span role="status"><b>{providerNames[choice.provider]} · {current.reached ? t.reached : limited ? t.last : t.near}</b>
      {current.reached && held && <> · {t.held}</>}
      {!limited && current.near && current.remaining !== null && <> · {percent(current.remaining)} {t.remaining}</>}
      {current.resets && <> · {t.reset} {new Date(current.resets * 1000).toLocaleString(language, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</>}
    </span>
    {options.length ? <button type="button" disabled={disabled} onClick={() => {
      select(options[0].provider);
      dialog.current?.showModal();
    }}>{t.change}</button> : <small>{t.none}</small>}
    <dialog ref={dialog} aria-label={t.change}>
      <h2>{t.change}</h2>
      <p>{t.hint} {choice.access === "edit" && t.access}</p>
      {options.map(item => <button type="button" key={item.provider} className="quota-option"
        aria-pressed={item.provider === target} onClick={() => select(item.provider)}>
        <ProviderBadge provider={item.provider} />{providerNames[item.provider]}
        <small>{item.remaining === null ? t.unknown : percent(item.remaining) + " " + t.remaining}</small>
      </button>)}
      <p>{t.plan}</p>
      <div className="form-buttons">
        <button type="button" onClick={() => dialog.current?.close()}>{t.cancel}</button>
        <button type="button" className="primary" disabled={!selected || disabled} onClick={() => {
          if (!selected) return;
          dialog.current?.close();
          acknowledge(selected.provider);
          pick({ provider: selected.provider, access: choice.access === "read" ? "read" : "ask", model: null });
        }}>{t.change}{selected && " · " + providerNames[selected.provider]}</button>
      </div>
    </dialog>
  </div>;
}
