import type { Target } from "./Review";
import type { Run } from "./Dialogs";
import { createContext, lazy, Suspense, useState, type ReactNode } from "react";
import type { Language } from "./language";
import type { Project } from "./workspaceApi";
import { Icon } from "./Icon";

export const Conversation = createContext<{ projects: Project[]; start: (project: number, title: string, body: string, folder?: string) => Promise<boolean> } | null>(null);

const Inbox = lazy(async () => ({ default: (await import("./lazy")).Inbox }));

export function useInbox(language: Language, hideDrawer: () => void, run: Run) {
  const [page, show] = useState<number>();
  const [selected, open] = useState<Target>();
  const close = () => { open(undefined); show(undefined); };
  function back() {
    if (!selected) return close();
    const row = document.querySelector<HTMLElement>(".inbox-row[aria-current=true]");
    open(undefined);
    requestAnimationFrame(() => row?.focus());
  }
  const commands = ["Pull requests", "Issues"].map((name, i) => ({
    id: i ? "issues" : "pulls", name, words: i ? "github issues sorun" : "github pr pull requests çekme istekleri",
    run: () => { hideDrawer(); open(undefined); show(i); },
  }));
  async function start(project: number, title: string, body: string, folder?: string) {
    const ok = await run({ type:"newChat", title,
      first: { id:crypto.randomUUID(), body, files:[] },
      checkout:folder ? {kind:"existing",folder} : undefined,
    }, {project,chat:null});
    if (ok) close();
    return ok;
  }
  return { commands, close, start, back,
    sidebar: <>{commands.map(({ id, name, run }, index) =>
      <button key={id} className="square" title={name} aria-label={name} hidden={page !== undefined} aria-current={page === index ? "page" : undefined} onClick={run}>
        <Icon name={index ? "issue" : "pull"} /></button>)}
      {page !== undefined && <button className="inbox-back" onClick={back}><Icon name="back" />{language === "tr" ? "Geri" : "Back"}</button>}</>,
    active: page !== undefined,
    buttons: commands.map(({ id, name, run }) => <button key={id} onClick={run}>
      <Icon name={id === "issues" ? "issue" : "pull"} />{name}</button>),
    render: (projects: Project[], lead: ReactNode, sidebar: boolean) => page !== undefined && <Suspense fallback={<small>GitHub…</small>}>
      <Inbox key={page} title={commands[page].name} issues={page === 1} projects={projects} language={language} back={back} selected={selected} open={open} sidebar={sidebar} lead={lead} />
    </Suspense>,
  };
}
