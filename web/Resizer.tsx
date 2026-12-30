import { useRef, useState } from "react";
import { readDevice, writeDevice } from "./device";

type Limits = { min: number; max: number; initial: number };

export function useWidth(key: string, { min, max, initial }: Limits) {
  const [width, set] = useState(() => {
    const saved = readDevice(key);
    return typeof saved === "number" && Number.isFinite(saved) && saved !== initial ? Math.max(min, Math.min(max, saved)) : initial;
  });
  return { width, min, max, initial, change: (value: number) => { set(value); writeDevice(key, value); } };
}

/** Drags a CSS width on its parent. React only learns the final value, so dragging stays smooth. */
export function Resizer({ label, variable, edge, width, min, max, initial, change }: ReturnType<typeof useWidth> & {
  label: string; variable: "--sidebar" | "--panel-width"; edge: "left" | "right";
}) {
  const from = useRef({ x: 0, width: 0 });
  const next = useRef(width);
  const limit = (value: number) => Math.round(Math.max(min, Math.min(max, value)));
  const sign = edge === "right" ? 1 : -1;
  return <div className={"resizer " + edge} role="separator" tabIndex={0} aria-orientation="vertical" aria-label={label} title={label}
    aria-valuemin={min} aria-valuemax={max} aria-valuenow={width || undefined}
    // WebKit otherwise starts a text selection in the panel behind the handle.
    onMouseDown={e => e.preventDefault()}
    onPointerDown={e => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      from.current = { x: e.clientX, width: e.currentTarget.parentElement!.getBoundingClientRect().width };
      next.current = width;
    }}
    onPointerMove={e => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
      next.current = limit(from.current.width + sign * (e.clientX - from.current.x));
      e.currentTarget.parentElement!.style.setProperty(variable, next.current + "px");
    }}
    onLostPointerCapture={() => { if (next.current !== width) change(next.current); }}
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
