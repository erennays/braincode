import { useState } from "react";
import type { Language } from "./language";
import { post, type Project } from "./workspaceApi";

export type GitAction =
  | { type: "stage" | "unstage"; path?: string }
  | { type: "commit"; message: string; all: boolean; reviewed?: string[] }
  | { type: "push" | "pull" }
  | { type: "switch"; branch: string; create?: boolean };
type Outcome = { ok: boolean; output: string };

const copy = {
  en: {
    commit: "Committed.", push: "Pushed.", pull: "Up to date.", running: "An agent is working in this folder. Wait for it to finish.",
    failed: "Git could not finish. Refresh to see the current state.", timeout: "Git did not finish in two minutes. Refresh before trying again.",
    name: "Use another branch name.",
  },
  tr: {
    commit: "Commit atıldı.", push: "Gönderildi.", pull: "Güncel.", running: "Bu klasörde bir ajan çalışıyor. Bitmesini bekle.",
    failed: "Git işlemi tamamlanamadı. Son durumu görmek için yenile.", timeout: "Git iki dakikada bitmedi. Tekrar denemeden önce yenile.",
    name: "Başka bir branch adı kullan.",
  },
};

/** Runs one Git write at a time and keeps the message Git printed when it refuses. */
export function useGitActions(project: Project | undefined, language: Language, done: () => void) {
  const t = copy[language];
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string }>();
  async function act(action: GitAction) {
    if (busy || !project) return false;
    setBusy(true);
    setNote(undefined);
    let ok = false;
    try {
      const result = await post<Outcome>("git/write", { project: project.id, chat: project.chat, folder: project.folder, action }, undefined, 130_000);
      ok = result.ok;
      if (!ok) setNote({ ok, text: result.output || t.failed });
      else if (action.type === "commit" || action.type === "push" || action.type === "pull") setNote({ ok, text: t[action.type] });
    } catch (error) {
      const code = (error as Error).message;
      setNote({ ok: false, text: code === "gitTimeout" ? t.timeout : code === "running" ? t.running
        : code === "invalid" && action.type === "switch" ? t.name : t.failed });
    }
    setBusy(false);
    done();
    return ok;
  }
  return { act, busy, note };
}
