import { createContext, useContext, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Reviewer } from "./Brain";
import { Icon } from "./Icon";

export const ActionSlots = createContext<{ plus: HTMLElement | null; more: HTMLElement | null }>({ plus: null, more: null });

/** Connects a conversation to the side panel: where its subagents show and how Brain hands a note to it. */
export const PanelBridge = createContext<{
  card?: HTMLElement | null; openAgents?: () => void;
  agents?: HTMLElement | null; openBrain?: () => void; register?: (reviewer?: Reviewer) => void;
}>({});

export function Action({ children, more = false }: { children: ReactNode; more?: boolean }) {
  const slot = useContext(ActionSlots)[more ? "more" : "plus"];
  return slot && createPortal(<div className="menu-item" onKeyDown={menuKeys} onBlur={e => {
    const menu = slot.closest("details");
    if (menu && !menu.contains(e.relatedTarget)) menu.open = false;
  }} onClickCapture={e => {
    if ((e.target as Element).closest("button")) close(slot);
  }} onChange={() => close(slot)}>{children}</div>, slot);
}

function close(node: HTMLElement) {
  const menu = node.closest("details");
  if (!menu) return;
  menu.open = false;
  menu.querySelector("summary")?.focus();
}

export function menuKeys(event: KeyboardEvent<HTMLElement>) {
  if (event.defaultPrevented) return;
  const menu = event.currentTarget.closest("details");
  if (!menu) return;
  if (event.target instanceof HTMLSelectElement && event.key !== "Escape") return;
  if (event.key === "Escape" && menu.open) {
    event.preventDefault();
    close(menu);
    return;
  }
  if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) menu.open = true;
  stepFocus(event, menu);
}

/** Moves focus through the enabled controls of a menu. Returns whether it used the key. */
export function stepFocus(event: KeyboardEvent, root: Element) {
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return false;
  event.preventDefault();
  const items = Array.from(root.querySelectorAll<HTMLElement>("button:enabled, select:enabled, a[href]")).filter(item => item.getClientRects().length);
  const index = items.indexOf(document.activeElement as HTMLElement);
  const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
    : event.key === "ArrowDown" ? index + 1 : index <= 0 ? items.length - 1 : index - 1;
  items[next % items.length]?.focus();
  return true;
}

export function ActionMenu({ label, slot, more = false }: {
  label: string; slot: (node: HTMLDivElement | null) => void; more?: boolean;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  return <details ref={ref} className="composer-menu" onKeyDown={menuKeys}
    onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }}>
    <summary className="square" title={label} aria-label={label} onClick={() => ref.current?.querySelector("summary")?.focus()}>
      <Icon name={more ? "more" : "add"} />
    </summary>
    <div ref={slot} className="action-list" />
  </details>;
}
