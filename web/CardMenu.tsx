import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { stepFocus } from "./ActionMenu";
import { Icon } from "./Icon";

export function CardMenu({ label, main, more, icon, children }: {
  icon?: "recent" | "update"; label: string; main?: ReactNode; more?: boolean; children: ReactNode;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const [open, show] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const box = menu.current!, arrow = anchor.current!, row = arrow.parentElement!;
    const place = () => {
      const rect = row.getBoundingClientRect();
      const width = icon === "update" ? 310 : Math.max(icon ? 205 : 0, rect.width);
      const below = innerHeight - rect.bottom - 12;
      const above = rect.top - 12;
      const up = below < Math.min(320, box.scrollHeight) && above > below;
      Object.assign(box.style, {
        width: width + "px", left: Math.max(6, Math.min(rect.right - width, innerWidth - width - 6)) + "px",
        top: up ? "auto" : rect.bottom + 4 + "px", bottom: up ? innerHeight - rect.top + 4 + "px" : "auto",
        maxHeight: Math.min(360, up ? above : below) + "px",
      });
    };
    box.showPopover();
    place();
    (box.querySelector<HTMLElement>("input, button:enabled, a[href]") ?? box).focus({ preventScroll: true });
    const observer = new ResizeObserver(place);
    observer.observe(row);
    observer.observe(box);
    window.addEventListener("resize", place);
    const card = row.closest(".info-card");
    const outside = (event: Event) => {
      if (!row.contains(event.target as Node)) show(false);
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("focusin", outside, true);
    card?.addEventListener("scroll", place);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("focusin", outside, true);
      observer.disconnect();
      window.removeEventListener("resize", place);
      card?.removeEventListener("scroll", place);
    };
  }, [open, icon]);
  function close() {
    show(false);
    anchor.current?.focus({ preventScroll: true });
  }
  return <>
    {main && <button aria-expanded={open} onClick={() => show(!open)}>{main}</button>}
    <button ref={anchor} className="square" title={label} aria-label={label} aria-expanded={open}
      onKeyDown={e => { if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); show(true); } }}
      onClick={() => show(!open)}><Icon name={icon ?? (more ? "more" : "down")} /></button>
    {open && <div ref={menu} className="card-menu" popover="manual" tabIndex={-1} aria-label={label}
      onClick={e => { if (!(e.target as Element).closest("[data-stay]") && (e.target as Element).closest("button:enabled, a[href]")) close(); }}
      onKeyDown={e => {
        if (e.key === "Escape") { e.preventDefault(); close(); }
        else if (!(e.target instanceof HTMLInputElement && ["Home", "End"].includes(e.key))) stepFocus(e, e.currentTarget);
      }}>{children}</div>}
  </>;
}
