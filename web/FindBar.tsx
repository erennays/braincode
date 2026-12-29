import { useEffect, useRef, useState } from "react";
import { findRanges } from "./find";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { shortcutOf } from "./shortcuts";
import "./palette.css";

const copy = {
  en: { find: "Find in conversation", none: "No matches", previous: "Previous match", next: "Next match", close: "Close find" },
  tr: { find: "Sohbette bul", none: "Eşleşme yok", previous: "Önceki eşleşme", next: "Sonraki eşleşme", close: "Aramayı kapat" },
};

function paint(name: string, ranges: Range[]) {
  if (!("highlights" in CSS)) return;
  if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges));
  else CSS.highlights.delete(name);
}

/** Asks grows with every request, so pressing the shortcut again selects the text to replace it. */
export function FindBar({ language, chat, asks, close }: { language: Language; chat: number; asks: number; close: () => void }) {
  const t = copy[language];
  const input = useRef<HTMLInputElement>(null);
  const origin = useRef<Element | null>(null);
  const [query, setQuery] = useState("");
  const [ranges, setRanges] = useState<Range[]>([]);
  const [at, move] = useState(0);
  const current = ranges.length ? Math.min(at, ranges.length - 1) : -1;

  useEffect(() => {
    origin.current ??= document.activeElement;
    input.current?.focus();
    input.current?.select();
  }, [asks]);
  useEffect(() => {
    const root = document.querySelector("main .history");
    if (!root) return;
    const search = () => {
      const found = findRanges(root, query);
      setRanges(found);
      return found;
    };
    const found = search();
    const top = root.getBoundingClientRect().top;
    // Starts from what is on screen, like the find bar of a browser.
    const start = found.findIndex(range => range.getBoundingClientRect().bottom > Math.max(top, 0));
    move(Math.max(start, 0));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => { timer ??= setTimeout(() => { timer = undefined; search(); }, 250); });
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [query, chat]);
  useEffect(() => {
    paint("found", ranges);
    paint("found-now", current < 0 ? [] : [ranges[current]]);
    return () => { paint("found", []); paint("found-now", []); };
  }, [ranges, current]);
  function step(by: number) {
    if (!ranges.length) return;
    const next = (current + by + ranges.length) % ranges.length;
    move(next);
    ranges[next].startContainer.parentElement?.scrollIntoView({ block: "center", inline: "nearest" });
  }
  function leave() {
    close();
    if (origin.current instanceof HTMLElement && origin.current.isConnected) origin.current.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (current >= 0) ranges[current].startContainer.parentElement?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [query, ranges.length > 0]);
  return <div className="find-bar" role="search" onKeyDown={event => {
    const shortcut = shortcutOf(event);
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); leave(); }
    else if (shortcut === "find") { event.preventDefault(); input.current?.select(); }
    else if (event.key === "Enter" && event.target === input.current && !event.nativeEvent.isComposing) {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1);
    }
  }}>
    <Icon name="search" />
    <input ref={input} value={query} maxLength={256} placeholder={t.find} aria-label={t.find} onChange={e => setQuery(e.target.value)} />
    <small role="status">{query.trim() ? ranges.length ? current + 1 + " / " + ranges.length : t.none : ""}</small>
    <button className="square" title={t.previous} aria-label={t.previous} disabled={!ranges.length} onClick={() => step(-1)}><Icon name="up" /></button>
    <button className="square" title={t.next} aria-label={t.next} disabled={!ranges.length} onClick={() => step(1)}><Icon name="down" /></button>
    <button className="square" title={t.close} aria-label={t.close} onClick={leave}><Icon name="close" /></button>
  </div>;
}
