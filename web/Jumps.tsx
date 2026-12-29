import { useEffect, useState, type RefObject } from "react";
import { stepFocus } from "./ActionMenu";
import type { Language } from "./language";

const label = { en: "Your messages", tr: "Mesajların" };

/** One line for each message the user sent. A line jumps to its message. */
export function Jumps({ frame, items, language, jump }: {
  frame: RefObject<HTMLElement | null>; items: { id: number; text: string }[]; language: Language; jump: (id: number) => void;
}) {
  const [current, mark] = useState<number>();
  const ids = items.map(item => item.id).join();
  useEffect(() => {
    const scroller = frame.current?.querySelector(".history");
    if (!scroller) return;
    let waiting = 0;
    const read = () => {
      waiting = 0;
      const line = scroller.getBoundingClientRect().top + scroller.clientHeight / 3;
      const passed = [...scroller.querySelectorAll<HTMLElement>("article.mine")].filter(item => item.getBoundingClientRect().top <= line);
      const last = passed.at(-1) ?? scroller.querySelector<HTMLElement>("article.mine");
      mark(Number(last?.id.replace("message-", "")) || undefined);
    };
    const later = () => { waiting ||= requestAnimationFrame(read); };
    later();
    scroller.addEventListener("scroll", later, { passive: true });
    return () => { cancelAnimationFrame(waiting); scroller.removeEventListener("scroll", later); };
  }, [ids]);
  return <nav className="jumps" aria-label={label[language]} onKeyDown={event => stepFocus(event, event.currentTarget)}>
    {items.map((item, i) => <button key={item.id} aria-label={item.text} aria-current={item.id === current ? "true" : undefined}
      tabIndex={item.id === current || (current === undefined && !i) ? 0 : -1} onClick={() => jump(item.id)}><span>{item.text}</span></button>)}
  </nav>;
}
