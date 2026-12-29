import { lazy, Suspense, useState, type ReactNode } from "react";
import type { Language } from "./language";
import type { Project } from "./workspaceApi";
import { Icon } from "./Icon";

const Inbox = lazy(async () => ({ default: (await import("./lazy")).Inbox }));

export function useInbox(language: Language, hideDrawer: () => void) {
  const [page, show] = useState<number>();
  const close = () => show(undefined);
  const commands = (language === "tr" ? ["Çekme istekleri", "Sorunlar"] : ["Pull requests", "Issues"]).map((name, i) => ({
    id: i ? "issues" : "pulls", name, words: i ? "github issues" : "github pr pull requests",
    run: () => { hideDrawer(); show(i); },
  }));
  return { commands, close,
    buttons: commands.map(({ id, name, run }) => <button className="inbox-link" key={id} onClick={run}>
      <Icon name={id === "issues" ? "bug" : "pull"} />{name}</button>),
    render: (projects: Project[], lead: ReactNode) => page !== undefined && <Suspense fallback={<small>GitHub…</small>}>
      <Inbox key={page} title={commands[page].name} issues={page === 1} projects={projects} language={language} close={close} lead={lead} />
    </Suspense>,
  };
}
