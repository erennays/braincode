import { useEffect, useState } from "react";
import type { Language } from "./language";
import { prepare, type Held } from "./fileData";
import { HeldFiles } from "./Attachments";
import { reveal } from "./Steps";
import { post, type Answer, type QuestionForm } from "./workspaceApi";
import "./questions.css";

const copy = {
  en: { async: "Work continues while you answer", attach: "Attach text files", reading: "Reading files…",
    limit: "Choose up to 8 UTF-8 text files, 256 KiB total. Their contents will be sent with your answer.",
    title: "Waiting for your answer", multiple: "Select one or more", single: "Choose one",
    custom: "Write your own answer", submit: "Send answers", hint: "Answers are saved in this conversation. Keep passwords and keys out." },
  tr: { async: "Sen yanıtlarken çalışma sürüyor", attach: "Metin dosyası ekle", reading: "Dosyalar okunuyor…",
    limit: "Toplam 256 KiB’a kadar en fazla 8 UTF-8 metin dosyası seç. İçerikleri yanıtınla gönderilecek.",
    title: "Yanıtın bekleniyor", multiple: "Bir veya daha fazla seç", single: "Birini seç",
    custom: "Kendi yanıtını yaz", submit: "Yanıtları gönder", hint: "Yanıtlar sohbete kaydedilir. Parola veya anahtar paylaşma." },
};

type Draft = Omit<Answer, "files"> & { files?: Held[] };
const drafts = new Map<number, Draft[]>();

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

export function Questions({ form, language, busy, send, attachments = true }: {
  attachments?: boolean;
  form: QuestionForm; language: Language; busy: boolean; send: (answers: Answer[]) => void;
}) {
  const t = copy[language];
  const [answers, set] = useState<Draft[]>(() => drafts.get(form.id) ??
    form.questions.map(() => ({ selected: [], text: "" })));
  const [reading, read] = useState<number>();
  const [failed, fail] = useState<number>();
  const locked = busy || reading !== undefined;
  async function attach(index: number, picked: File[]) {
    if (!picked.length || locked) return;
    read(index);
    fail(undefined);
    try {
      const existing = answers.flatMap(a => a.files ?? []);
      const total = existing.reduce((sum, f) => sum + new TextEncoder().encode(f.data).length, 0);
      if (existing.length + picked.length > 8 || picked.some(f => f.type.startsWith("image/")) ||
          total + picked.reduce((sum, f) => sum + f.size, 0) > 256 * 1024) throw new Error("limit");
      const files = await Promise.all(picked.map(prepare));
      const current = answers[index];
      change(index, { ...current, files: [...(current.files ?? []), ...files] });
    } catch { fail(index); }
    finally { read(undefined); }
  }
  function change(index: number, answer: Draft) {
    const next = answers.map((value, i) => i === index ? answer : value);
    set(next);
    drafts.set(form.id, next);
    if (drafts.size > 64) drafts.delete(drafts.keys().next().value!);
  }
  return <section className="questions" aria-label={form.asynchronous ? t.async : t.title}>
    <strong role="status">{form.asynchronous ? t.async : t.title}</strong>
    {form.questions.map((q, i) => {
      const current = answers[i];
      return <fieldset key={i} disabled={locked}>
        <legend>{i + 1}. {reveal(q.question)}</legend>
        {!!q.options.length && <small>{q.multiple ? t.multiple : t.single}</small>}
        {q.options.map((option, j) => {
          const checked = current.selected.includes(j);
          return <label key={j}>
            <input type={q.multiple ? "checkbox" : "radio"} name={"question-" + form.id + "-" + i}
              disabled={!!current.files?.length} checked={checked} onChange={() => change(i, { text: "", selected: !q.multiple ? [j]
                : checked ? current.selected.filter(n => n !== j) : [...current.selected, j] })} />
            <span>{reveal(option.label)}{option.description && <small>{reveal(option.description)}</small>}</span>
          </label>;
        })}
        <textarea rows={1} aria-label={t.custom + " " + (i + 1)} placeholder={t.custom} value={current.text}
          maxLength={4096} onChange={e => change(i, { ...current, selected: [], text: e.target.value })} />
        {!!current.files?.length && <HeldFiles language={language} files={current.files}
          remove={key => change(i, { ...current, files: current.files?.filter(f => f.key !== key) })} />}
        {!!current.selected.length && <button type="button" onClick={() => change(i, { selected: [], text: "" })}>{t.custom}</button>}
        {attachments && !current.selected.length && <label className="answer-attach">{t.attach}
          <input type="file" multiple onChange={e => {
            void attach(i, Array.from(e.target.files ?? []));
            e.target.value = "";
          }} />
        </label>}
        {reading === i && <small role="status">{t.reading}</small>}
        {failed === i && <small role="alert">{t.limit}</small>}
      </fieldset>;
    })}
    <footer><small>{t.hint} {attachments && t.limit}</small>
      <button type="button" className="primary" disabled={locked || answers.some(a => !a.selected.length && !a.text.trim() && !a.files?.length)}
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
