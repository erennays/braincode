import { Icon } from "./Icon";
import { Action } from "./ActionMenu";
import { useRef, useState } from "react";
import { Markdown } from "./Reply";
import type { Language } from "./language";
import type { Snapshot } from "./workspaceApi";

export const planningCopy = {
  en: {
    plan: "Plan", active: "Planning · Read-only", review: "Review plan", close: "Close",
    revise: "Revise", implement: "Prepare implementation · Ask first",
    hint: "Choose a plan to quote in the draft. Review the request before sending.",
    unsupported: "Plan mode requires a verified read-only connection. Choose Codex, Claude or Copilot.",
    reviseText: "Revise this plan", implementText: "Implement this plan", long: "The quote would exceed the draft limit.",
  },
  tr: {
    plan: "Plan", active: "Planlama · Salt okunur", review: "Planı incele", close: "Kapat",
    revise: "Revize et", implement: "Uygulamayı hazırla · Önce sor",
    hint: "Taslağa alıntılamak için bir plan seç. Göndermeden önce isteğini incele.",
    unsupported: "Plan modu doğrulanmış salt okunur bağlantı gerektirir. Codex, Claude veya Copilot seç.",
    reviseText: "Bu planı revize et", implementText: "Bu planı uygula", long: "Alıntı taslak sınırını aşıyor.",
  },
};

export function Planning({ child, language, messages, active, supported, disabled, draft, toggle, prepare }: {
  child: boolean; language: Language; messages: Snapshot["messages"]; active: boolean; supported: boolean;
  disabled: boolean; draft: string; toggle: () => void; prepare: (text: string, revise: boolean) => void;
}) {
  const t = planningCopy[language];
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, show] = useState(false);
  const [selected, select] = useState<number>();
  const plans = messages.filter(m => m.plan && m.status === "complete" && m.body.trim());
  const plan = plans.find(m => m.id === selected) ?? plans.at(-1);
  const quote = (revise: boolean) => {
    const action = revise ? t.reviseText : t.implementText;
    return action + " (#" + plan?.id + ")\n\n" + plan?.body.replace(/^/gm, "> ") + "\n\n" + draft;
  };
  const tooLong = open && !!plan && Math.max(quote(true).length, quote(false).length) > 120000;
  function apply(revise: boolean) {
    prepare(quote(revise), revise);
    dialog.current?.close();
  }
  return <div className="planning">
    <Action><button type="button" aria-pressed={active} disabled={disabled || (!active && !supported)}
      title={supported ? t.active : t.unsupported} onClick={toggle}>
      <Icon name="note" />{active ? t.active : t.plan}{!active && !supported && <small>{t.unsupported}</small>}
    </button></Action>
    {active && !supported && <small role="alert">{t.unsupported}</small>}
    {plan && <>
      <Action><button type="button" disabled={disabled} onClick={() => { show(true); dialog.current?.showModal(); }}>{t.review}</button></Action>
      <dialog ref={dialog} onClose={() => show(false)} aria-label={t.review}>
        <h2>{t.review}</h2>
        <select value={plan.id} aria-label={t.plan} onChange={event => select(Number(event.target.value))}>
          {plans.map(item => <option key={item.id} value={item.id}>#{item.id} · {item.body.slice(0, 70)}</option>)}
        </select>
        <div className="plan-preview">{open && <Markdown key={plan.id} body={plan.body} language={language} />}</div>
        <p>{tooLong ? t.long : t.hint}</p>
        <footer className="row">
          <button type="button" onClick={() => dialog.current?.close()}>{t.close}</button>
          <button type="button" disabled={disabled || tooLong || !supported} onClick={() => apply(true)}>{t.revise}</button>
          {!child && <button type="button" className="primary" disabled={disabled || tooLong} onClick={() => apply(false)}>{t.implement}</button>}
        </footer>
      </dialog>
    </>}
  </div>;
}
