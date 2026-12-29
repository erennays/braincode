import { useEffect, useState, type RefObject } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";

const label = { en: "Quote", tr: "Alıntıla" };

export const quoted = (text: string) => text.trim().split(/\r?\n/).map(line => line ? "> " + line : ">").join("\n") + "\n\n";

/** Offers to quote text selected inside one agent reply. */
export function Quote({ frame, language, add }: { frame: RefObject<HTMLElement | null>; language: Language; add: (text: string) => void }) {
  const [spot, place] = useState<{ text: string; left: number; top: number }>();
  useEffect(() => {
    let held = false;
    const read = () => {
      const root = frame.current;
      const selection = getSelection();
      const text = selection?.toString().trim();
      if (held || !root || !selection?.rangeCount || !text) return place(undefined);
      const range = selection.getRangeAt(0);
      const common = range.commonAncestorContainer;
      const reply = (common instanceof Element ? common : common.parentElement)?.closest("article:not(.mine)");
      if (!reply || !root.contains(reply)) return place(undefined);
      const box = range.getBoundingClientRect();
      const outer = root.getBoundingClientRect();
      if (box.bottom < outer.top || box.top > outer.bottom) return place(undefined);
      const above = box.top - outer.top - 42;
      place({
        text, left: Math.max(56, Math.min(outer.width - 56, box.left + box.width / 2 - outer.left)),
        top: above > 4 ? above : Math.min(outer.height - 42, box.bottom - outer.top + 8),
      });
    };
    // A button that follows the pointer while text is being selected would get in the way.
    const down = (event: PointerEvent) => { held = event.pointerType === "mouse"; };
    const up = () => { held = false; requestAnimationFrame(read); };
    const scroller = frame.current?.querySelector(".history");
    document.addEventListener("selectionchange", read);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    scroller?.addEventListener("scroll", read, { passive: true });
    return () => {
      document.removeEventListener("selectionchange", read);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      scroller?.removeEventListener("scroll", read);
    };
  }, []);
  return spot && <button className="quote-button" style={{ left: spot.left, top: spot.top }} onPointerDown={event => event.preventDefault()}
    onClick={() => {
      add(quoted(spot.text));
      getSelection()?.removeAllRanges();
      place(undefined);
      const box = frame.current?.parentElement?.querySelector<HTMLTextAreaElement>(".composer > textarea");
      requestAnimationFrame(() => {
        box?.focus();
        box?.setSelectionRange(box.value.length, box.value.length);
      });
    }}><Icon name="quote" />{label[language]}</button>;
}
