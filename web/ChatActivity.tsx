import { useEffect, useEffectEvent, useState } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { post } from "./workspaceApi";

export const labels = {
  working: { en: "Working", tr: "Çalışıyor", icon: "clock" },
  approval: { en: "Approval", tr: "Onay", icon: "lock" },
  question: { en: "Question", tr: "Soru", icon: "chat" },
  finished: { en: "Finished", tr: "Bitti", icon: "check" },
  unread: { en: "Unread", tr: "Okunmadı", icon: "unread" },
  due: { en: "Reminder", tr: "Hatırlatma", icon: "clock" },
  failed: { en: "Failed", tr: "Hata", icon: "close" },
} as const;
type Status = keyof typeof labels;
export type Activity = Record<number, { message: number; status: Status }>;

const windowId = crypto.randomUUID();
let inTray = false;


function reportHidden(open: number[]) {
  void fetch("/api/activity", {
    method: "POST", keepalive: true,
    headers: { "Content-Type": "application/json", "X-BrainCode-Client": "web" },
    body: JSON.stringify({ window: windowId, open, hidden: true }),
  }).catch(() => {});
}

export function useActivity(rendered: string, panes: string, revision: number, sync: () => void) {
  const refresh = useEffectEvent((moved: number) => { if (moved > revision) sync(); });
  const [activity, set] = useState<Activity>();
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    let busy = false;
    const open: number[] = JSON.parse(panes);
    const visible = new Map<number, number>(JSON.parse(rendered));
    async function check() {
      if (controller.signal.aborted || busy) return;
      busy = true;
      if (!document.hidden && !inTray) {
        try {
          const seen = [...visible];
          const { activity: next, revision: moved } = await post<{ activity: Activity; revision: number }>(
            "activity", { seen, window: windowId, open }, controller.signal);
          if (seen.length) visible.clear();
          if (!document.hidden) refresh(moved);
          set(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
        } catch { /* Keep the last known state until the host responds. */ }
      }
      busy = false;
      if (!controller.signal.aborted && !document.hidden && !inTray) timer = window.setTimeout(check, 1500);
    }
    function leave() { reportHidden([]); }
    function hide() { inTray = true; checkVisible(); }
    function show() { inTray = false; checkVisible(); }
    checkVisible();
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", checkVisible);
    window.addEventListener("braincode-hide", hide);
    window.addEventListener("braincode-show", show);
    document.addEventListener("visibilitychange", checkVisible);
    function checkVisible() {
      clearTimeout(timer);
      if (inTray || document.hidden) reportHidden(inTray ? [] : open);
      else void check();
    }
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", checkVisible);
      window.removeEventListener("braincode-hide", hide);
      window.removeEventListener("braincode-show", show);
      document.removeEventListener("visibilitychange", checkVisible);
    };
  }, [rendered, panes]);
  return activity;
}

export function ChatActivity({ status, language, time }: { status?: Status; language: Language; time: string }) {
  return <small className="chat-activity" data-status={status}>
    {status ? <><Icon name={labels[status].icon} />{labels[status][language]}</> : time}
  </small>;
}
