import { useEffect, useState } from "react";
import type { Language } from "./language";
import { reveal } from "./Steps";
import { post, type Answer, type QuestionForm } from "./workspaceApi";
import "./questions.css";

const copy = {
  en: { title: "Waiting for your answer", multiple: "Select one or more", single: "Choose one",
    custom: "Write your own answer", submit: "Send answers", hint: "Answers are saved in this conversation. Keep passwords and keys out." },
  tr: { title: "Yanıtın bekleniyor", multiple: "Bir veya daha fazla seç", single: "Birini seç",
    custom: "Kendi yanıtını yaz", submit: "Yanıtları gönder", hint: "Yanıtlar sohbete kaydedilir. Parola veya anahtar paylaşma." },
};

const drafts = new Map<number, Answer[]>();

export function usePendingQuestions() {
  const [pending, setPending] = useState<number[]>([]);
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function check() {
      if (controller.signal.aborted) return;
      if (!document.hidden) {
        try {
          const ids = await post<number[]>("questions", {}, controller.signal);
          setPending(prev => prev.length === ids.length && prev.every(id => ids.includes(id)) ? prev : ids);
        } catch { /* Keep the last known state until the host responds. */ }
      }
      if (!controller.signal.aborted) timer = window.setTimeout(check, 2000);
    }
    void check();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);
  return pending;
}

export function Questions({ form, language, busy, send }: {
  form: QuestionForm; language: Language; busy: boolean; send: (answers: Answer[]) => void;
}) {
  const t = copy[language];
  const [answers, set] = useState<Answer[]>(() => drafts.get(form.id) ??
    form.questions.map(() => ({ selected: [], text: "" })));
  function change(index: number, answer: Answer) {
    const next = answers.map((value, i) => i === index ? answer : value);
    set(next);
    drafts.set(form.id, next);
    if (drafts.size > 64) drafts.delete(drafts.keys().next().value!);
  }
  return <section className="questions" aria-label={t.title}>
    <strong role="status">{t.title}</strong>
    {form.questions.map((q, i) => {
      const current = answers[i];
      return <fieldset key={i} disabled={busy}>
        <legend>{i + 1}. {reveal(q.question)}</legend>
        {!!q.options.length && <small>{q.multiple ? t.multiple : t.single}</small>}
        {q.options.map((option, j) => {
          const checked = current.selected.includes(j);
          return <label key={j}>
            <input type={q.multiple ? "checkbox" : "radio"} name={"question-" + form.id + "-" + i}
              checked={checked} onChange={() => change(i, { text: "", selected: !q.multiple ? [j]
                : checked ? current.selected.filter(n => n !== j) : [...current.selected, j] })} />
            <span>{reveal(option.label)}{option.description && <small>{reveal(option.description)}</small>}</span>
          </label>;
        })}
        <textarea rows={1} aria-label={t.custom + " " + (i + 1)} placeholder={t.custom} value={current.text}
          maxLength={4096} onChange={e => change(i, { selected: [], text: e.target.value })} />
      </fieldset>;
    })}
    <footer><small>{t.hint}</small>
      <button type="button" className="primary" disabled={busy || answers.some(a => !a.selected.length && !a.text.trim())}
        onClick={() => send(answers)}>{t.submit}</button>
    </footer>
  </section>;
}

export function clearAnswers(id: number) {
  drafts.delete(id);
}

export function QuestionBadge({ language }: { language: Language }) {
  return <span className="question-badge" title={copy[language].title} aria-label={copy[language].title} role="img">?</span>;
}
