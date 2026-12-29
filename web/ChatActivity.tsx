import { useEffect, useState } from "react";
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

export function useActivity(rendered: string) {
  const [activity, set] = useState<Activity>();
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    let busy = false;
    const visible = new Map<number, number>(JSON.parse(rendered));
    async function check() {
      if (controller.signal.aborted || busy) return;
      busy = true;
      if (!document.hidden) {
        try {
          const seen = [...visible];
          const next = await post<Activity>("activity", { seen }, controller.signal);
          visible.clear();
          set(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
        } catch { /* Keep the last known state until the host responds. */ }
      }
      busy = false;
      if (!controller.signal.aborted) timer = window.setTimeout(check, 1500);
    }
    void check();
    document.addEventListener("visibilitychange", checkVisible);
    function checkVisible() {
      clearTimeout(timer);
      void check();
    }
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", checkVisible);
    };
  }, [rendered]);
  return activity;
}

export function ChatActivity({ status, language, time }: { status?: Status; language: Language; time: string }) {
  return <small className="chat-activity" data-status={status}>
    {status ? <><Icon name={labels[status].icon} />{labels[status][language]}</> : time}
  </small>;
}
