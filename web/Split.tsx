import { useRef, useState, type ReactNode } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { workspaceCopy } from "./workspaceCopy";
import "./split.css";

const key = "braincode.split";

export function splitPercent(value: number) {
  return Number.isFinite(value) ? Math.max(28, Math.min(72, Math.round(value))) : 50;
}

function stored() {
  try { return splitPercent(Number(localStorage.getItem(key) ?? 50)); }
  catch { return 50; }
}

type Pane = { id: number; name: string; content: ReactNode };

type Props = {
  language: Language; main: Pane; second?: Pane;
  active: number; activate: (id: number) => void; close: () => void;
};

export function Split({ language, main, second, active, activate, close }: Props) {
  const t = workspaceCopy[language];
  const [width, setWidth] = useState(stored);
  const [reverse, swap] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  function resize(value: number, persist = true) {
    const percent = splitPercent(value);
    setWidth(percent);
    if (persist) {
      try { localStorage.setItem(key, String(percent)); }
      catch { /* Keep the layout until the user leaves the conversation. */ }
    }
  }
  function drag(x: number, persist: boolean) {
    const box = container.current?.getBoundingClientRect();
    if (box && box.width > 10) resize(100 * (x - box.left - 5) / (box.width - 10), persist);
  }
  function pane(item: Pane) {
    return <section className="chat-pane" key={item.id} aria-label={item.name} data-active={active === item.id}
      onFocusCapture={() => activate(item.id)} onPointerDownCapture={() => activate(item.id)}>
      {second && <div className="pane-title">
        <span className="truncate" title={item.name}>{item.name}</span>
        {item === second && <>
          <button className="square swap-panes" title={t.swapPanes} aria-label={t.swapPanes}
            onClick={() => swap(value => !value)}><Icon name="swap" /></button>
          <button className="square close-pane" title={t.closeSplit} aria-label={t.closeSplit}
            onClick={close}><Icon name="close" /></button>
        </>}
      </div>}
      {item.content}
    </section>;
  }
  return <div ref={container} className={second ? "chat-deck split" : "chat-deck"}
    style={second ? { gridTemplateColumns: "minmax(0," + width + "fr) 10px minmax(0," + (100 - width) + "fr)" } : undefined}>
    {pane(second && reverse ? second : main)}
    {second && <div className="divider" role="separator" tabIndex={0} aria-label={t.resizePanes} title={t.resizePanes}
      aria-orientation="vertical" aria-valuemin={28} aria-valuemax={72} aria-valuenow={width}
      onMouseDown={e => e.preventDefault()}
      onPointerDown={e => { if (e.button === 0) e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e.clientX, false); }}
      onPointerUp={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e.clientX, true); }}
      onDoubleClick={() => resize(50)}
      onKeyDown={e => {
        if (e.key === "ArrowLeft") resize(width - 2);
        else if (e.key === "ArrowRight") resize(width + 2);
        else if (e.key === "Home") resize(28);
        else if (e.key === "End") resize(72);
        else if (e.key === "Enter") resize(50);
        else return;
        e.preventDefault();
      }} />}
    {second && pane(reverse ? main : second)}
  </div>;
}
