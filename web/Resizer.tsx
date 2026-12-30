import { useRef, useState } from "react";
import { readDevice, writeDevice } from "./device";

type Limits = { min: number; max: number; initial: number };

export function useWidth(key: string, { min, max, initial }: Limits) {
  const [width, set] = useState(() => {
    const saved = readDevice(key);
    return typeof saved === "number" && Number.isFinite(saved) && saved !== initial ? Math.max(min, saved) : initial;
  });
  return { width: Math.min(width, max), min, max, initial, change: (value: number) => { set(value); writeDevice(key, value); } };
}

/** Drags a CSS width on its parent. React only learns the final value, so dragging stays smooth. */
export function Resizer({ label, variable, edge, width, min, max, initial, change, collapse }: ReturnType<typeof useWidth> & {
  collapse?: () => void;
  label: string; variable: "--sidebar" | "--panel-width"; edge: "left" | "right";
}) {
  const drag = useRef<{ id: number; x: number; start: number; next: number } | null>(null);
  const finish = (handle: HTMLDivElement, pointer: number, commit: boolean) => {
    const current = drag.current;
    if (current?.id !== pointer) return;
    drag.current = null;
    const parent = handle.parentElement!;
    parent.removeAttribute("data-collapsing");
    if (width) parent.style.setProperty(variable, width + "px");
    else parent.style.removeProperty(variable);
    if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    if (!commit) return;
    if (current.next === 0 && collapse) collapse();
    else if (current.next !== width) change(limit(current.next));
  };
  const limit = (value: number) => Math.round(Math.max(min, Math.min(max, value)));
  const sign = edge === "right" ? 1 : -1;
  return <div className={"resizer " + edge} role="separator" tabIndex={0} aria-orientation="vertical" aria-label={label} title={label}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={width || undefined}
    // WebKit otherwise starts a text selection in the panel behind the handle.
    onMouseDown={e => e.preventDefault()}
    onPointerDown={e => {
      if (e.button !== 0 || drag.current) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { id: e.pointerId, x: e.clientX, start: e.currentTarget.parentElement!.getBoundingClientRect().width, next: width };
    }}
    onPointerMove={e => {
      const current = drag.current;
      if (current?.id !== e.pointerId) return;
      const raw = current.start + sign * (e.clientX - current.x);
      const parent = e.currentTarget.parentElement!;
      current.next = collapse && raw < min / 2 ? 0 : limit(raw);
      if (collapse) parent.toggleAttribute("data-collapsing", current.next === 0);
      parent.style.setProperty(variable, (current.next || min) + "px");
    }}
    onPointerUp={e => finish(e.currentTarget, e.pointerId, true)}
    onPointerCancel={e => finish(e.currentTarget, e.pointerId, false)}
    onLostPointerCapture={e => finish(e.currentTarget, e.pointerId, false)}
    onDoubleClick={() => change(initial)}
    onKeyDown={e => {
      const current = e.currentTarget.parentElement!.getBoundingClientRect().width;
      const step = e.shiftKey ? 48 : 16;
      if (e.key === "ArrowLeft") change(limit(current - sign * step));
      else if (e.key === "ArrowRight") change(limit(current + sign * step));
      else if (e.key === "Enter") change(initial);
      else return;
      e.preventDefault();
    }} />;
}
