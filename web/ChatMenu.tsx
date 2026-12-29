import { standalone } from "./standalone";
import { useEffect, useRef } from "react";
import { stepFocus } from "./ActionMenu";
import { Icon } from "./Icon";
import type { Chat } from "./workspaceApi";
import type { workspaceCopy } from "./workspaceCopy";

export type ChatCommand = "rename" | "shorten" | "moveChat" | "child" | "split" | "labels" | "delete" | "pin" | "archive" | "unread" | "settle" | "snooze";

/** The same actions back the header menu and a right-click in the sidebar. */
export function ChatActions({ chat, text: t, act, movable, splittable }: {
  chat: Chat; text: typeof workspaceCopy.en; act: (command: ChatCommand) => void; movable: boolean; splittable: boolean;
}) {
  return <>
    <button onClick={() => act("rename")}><Icon name="edit" />{t.rename}</button>
    {!!chat.activity && <button title={t.shortenHint} onClick={() => act("shorten")}><Icon name="robot" />{t.shorten}</button>}
    <button onClick={() => act("pin")}><Icon name="pin" />{chat.pinned ? t.unpinChat : t.pinChat}</button>
    {chat.shelf !== "unread" && <button onClick={() => act("unread")}><Icon name="unread" />{t.unread}</button>}
    <button onClick={() => act("settle")}><Icon name={chat.shelf === "settled" || chat.shelf === "snoozed" ? "refresh" : "check"} />
      {chat.shelf === "settled" || chat.shelf === "snoozed" ? t.unsettle : t.settle}</button>
    {chat.shelf !== "snoozed" && <button onClick={() => act("snooze")}><Icon name="clock" />{t.snooze}</button>}
    {!chat.parent && movable && <button onClick={() => act("moveChat")}><Icon name="folder" />{t.moveChat}</button>}
    {!chat.parent && chat.project !== standalone && <button onClick={() => act("child")}><Icon name="add" />{t.child}</button>}
    {splittable && <button className="split-open" onClick={() => act("split")}><Icon name="split" />{t.split}</button>}
    <button className="edit-labels" onClick={() => act("labels")}><Icon name="tag" />{t.labels}</button>
    <button onClick={() => act("archive")}><Icon name="archive" />{t.archive}</button>
    <button className="destructive" onClick={() => act("delete")}><Icon name="trash" />{t.delete}</button>
  </>;
}

export type MenuPoint = { chat: Chat; x: number; y: number };

export function ContextMenu({ point, close, children }: { point: MenuPoint; close: () => void; children: React.ReactNode }) {
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = menu.current!;
    const from = document.activeElement as HTMLElement | null;
    element.showPopover();
    const box = element.getBoundingClientRect();
    element.style.left = Math.max(8, Math.min(point.x, innerWidth - box.width - 8)) + "px";
    element.style.top = Math.max(8, Math.min(point.y, innerHeight - box.height - 8)) + "px";
    element.querySelector<HTMLElement>("button")?.focus();
    const toggled = (event: Event) => {
      if ((event as ToggleEvent).newState !== "closed") return;
      if (element.contains(document.activeElement) || document.activeElement === document.body) from?.focus();
      close();
    };
    element.addEventListener("toggle", toggled);
    return () => element.removeEventListener("toggle", toggled);
  }, []);
  return <div ref={menu} popover="auto" className="context-menu" role="group" aria-label={point.chat.title}
    onKeyDown={e => stepFocus(e, e.currentTarget)} onClick={e => { if ((e.target as Element).closest("button")) menu.current?.hidePopover(); }}>
    {children}
  </div>;
}
