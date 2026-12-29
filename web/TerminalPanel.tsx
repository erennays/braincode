import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { Icon } from "./Icon";
import { post, type Project } from "./workspaceApi";
import type { Language } from "./language";
import { shortcutOf } from "./shortcuts";
import "@xterm/xterm/css/xterm.css";
import "./terminal.css";

const copy = {
  en: {
    shell: "Shell", open: "Open terminal", hide: "Hide panel", clear: "Clear history",
    close: "Close terminal", exit: "Shell exited", failed: "Terminal unavailable. Reopen the panel to reconnect.",
    confirm: "Close the active terminal? This stops its shell and discards its history.",
    start: "A shell will run in this project with your system permissions.",
    attach: "Add selection to draft", cancel: "Cancel", retry: "Refresh",
  },
  tr: {
    shell: "Kabuk", open: "Terminal aç", hide: "Paneli gizle", clear: "Geçmişi temizle",
    close: "Terminali kapat", exit: "Kabuk kapandı", failed: "Terminale ulaşılamadı. Yeniden bağlanmak için paneli tekrar aç.",
    confirm: "Etkin terminal kapatılsın mı? Kabuk durur ve terminal geçmişi silinir.",
    start: "Kabuk bu projede senin sistem yetkilerinle çalışacak.",
    attach: "Seçimi taslağa ekle", cancel: "Vazgeç", retry: "Yenile",
  },
};

type Tab = { id: number; shell: string; number: number };
type List = { tabs: Tab[]; shells: string[] };
type Page = { bytes: number[]; cursor: number; reset: boolean; more: boolean; eof: boolean };
type Props = {
  project: Project;
  language: Language;
  /** The bottom drawer has its own hide button. A panel tab does not need one. */
  hide?: () => void;
  /** Hidden terminals keep running on the host but stop asking for output. */
  visible?: boolean;
  attach?: (value: string) => void;
};

function call<T>(project: Project, action: object) {
  return post<T>("terminal", { project: project.id, chat: project.chat, action });
}

const leaves = (event: Parameters<typeof shortcutOf>[0]) => ["terminal", "panel"].includes(String(shortcutOf(event)));

export default function TerminalPanel({ project, language, hide, visible = true, attach }: Props) {
  const t = copy[language];
  const [list, setList] = useState<List>();
  const [shell, setShell] = useState("");
  const [id, select] = useState<number>();
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [exited, setExited] = useState(false);
  const [selection, setSelection] = useState("");
  const [retry, setRetry] = useState(0);
  const shown = useRef(visible);
  const resume = useRef<() => void>(undefined);
  useEffect(() => {
    shown.current = visible;
    if (visible) resume.current?.();
  }, [visible]);
  const mount = useRef<HTMLDivElement>(null);
  const confirm = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let active = true;
    call<List>(project, { type: "list" }).then(result => {
      if (!active) return;
      setList(result);
      setShell(result.shells[0] ?? "");
      let saved = 0;
      try { saved = Number(sessionStorage.getItem("braincode.terminal." + project.id)); }
      catch { /* Session storage can be disabled. */ }
      select(result.tabs.find(tab => tab.id === saved)?.id ?? result.tabs[0]?.id);
      setFailed(!result.shells.length);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [project.id, retry]);

  useEffect(() => {
    const element = mount.current;
    if (!element || !id) return;
    let active = true;
    try { sessionStorage.setItem("braincode.terminal." + project.id, String(id)); }
    catch { /* The session is still available in the tab list. */ }
    let cursor = 0;
    let timer: ReturnType<typeof setTimeout>;
    let writes = Promise.resolve();
    setExited(false);
    setSelection("");
    const palette = () => {
      const style = getComputedStyle(element);
      const color = (name: string) => style.getPropertyValue(name).trim();
      return { background: color("--rail"), foreground: color("--ink"), cursor: color("--accent") };
    };
    const term = new Terminal({
      scrollback: 5000, fontSize: 13, fontFamily: "ui-monospace, monospace", disableStdin: true,
      theme: palette(), minimumContrastRatio: 4.5,
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // These two leave the terminal, so the shell must not receive them.
    term.attachCustomKeyEventHandler(event => !leaves(event));
    term.open(element);
    const colors = new MutationObserver(() => { term.options.theme = palette(); });
    colors.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    const fail = () => { if (active) setFailed(true); };
    const resize = () => {
      if (!active || !element.clientWidth || !element.clientHeight) return;
      fit.fit();
      void call(project, { type: "resize", id, cols: term.cols, rows: term.rows }).catch(fail);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(element);
    term.onSelectionChange(() => setSelection(term.getSelection()));
    term.onData(data => {
      writes = writes.then(async () => {
        if (active && data) await call(project, { type: "write", id, data });
      });
      void writes.catch(fail);
    });
    async function read() {
      if (!shown.current) {
        resume.current = () => { resume.current = undefined; void read(); };
        return;
      }
      try {
        const page = await call<Page>(project, { type: "read", id, cursor });
        if (!active) return;
        if (page.reset) term.reset();
        cursor = page.cursor;
        if (page.bytes.length) await new Promise<void>(done => term.write(Uint8Array.from(page.bytes), done));
        if (!active) return;
        if (page.eof) {
          setExited(true);
          term.options.disableStdin = true;
          return;
        }
        if (!page.more && term.options.disableStdin) {
          term.options.disableStdin = false;
          if (!document.querySelector("dialog[open]")) term.focus();
        }
        timer = setTimeout(read, page.more ? 0 : page.bytes.length ? 40 : 160);
      } catch { fail(); }
    }
    void read();
    return () => {
      active = false;
      resume.current = undefined;
      clearTimeout(timer);
      observer.disconnect();
      colors.disconnect();
      term.dispose();
    };
  }, [id, project.id, retry]);

  async function change(type: "open" | "clear" | "close") {
    if (!list || pending) return;
    setPending(true);
    try {
      if (type === "open") {
        const tab = await call<Tab>(project, { type, shell, folder: project.folder });
        setList({ ...list, tabs: [...list.tabs, tab] });
        select(tab.id);
      } else {
        await call(project, { type, id });
        if (type === "close") {
          const tabs = list.tabs.filter(tab => tab.id !== id);
          setList({ ...list, tabs });
          select(tabs.at(-1)?.id);
        }
      }
      setFailed(false);
    } catch { setFailed(true); }
    finally { setPending(false); }
  }

  return <section className="terminal-panel" aria-label="Terminal">
    <div className="terminal-bar">
      <div className="terminal-tabs">
        {list?.tabs.map(tab => <button key={tab.id} aria-pressed={tab.id === id}
          disabled={pending} onClick={() => select(tab.id)}>{tab.shell} {tab.number}</button>)}
      </div>
      <select aria-label={t.shell} value={shell} onChange={e => setShell(e.target.value)}>
        {list?.shells.map(name => <option key={name}>{name}</option>)}
      </select>
      <button className="square add-terminal" title={t.open} aria-label={t.open} disabled={!shell || pending}
        onClick={() => change("open")}><Icon name="add" /></button>
      {id && <>
        <button className="square clear-terminal" title={t.clear} aria-label={t.clear}
          disabled={pending || exited} onClick={() => change("clear")}><Icon name="clear" /></button>
        <button className="square close-terminal" title={t.close} aria-label={t.close}
          disabled={pending} onClick={() => confirm.current?.showModal()}><Icon name="trash" /></button>
      </>}
      {hide && <button className="square hide-terminal" aria-label={t.hide} title={t.hide} onClick={hide}><Icon name="down" /></button>}
    </div>
    {failed && <div className="terminal-info" role="alert">{t.failed}
      <button onClick={() => { setFailed(false); setRetry(retry + 1); }}>{t.retry}</button>
    </div>}
    {!id && list && !failed && <div className="terminal-intro">
      <code>{project.folder}</code><p>{t.start}</p>
      <button className="secondary" disabled={pending} onClick={() => change("open")}><Icon name="terminal" />{t.open}</button>
    </div>}
    {id && <div ref={mount} className="terminal-view" onKeyDown={e => { if (!leaves(e)) e.stopPropagation(); }} />}
    {id && exited && <small role="status">{t.exit}</small>}
    {id && attach && selection && <button className="attach-output" onClick={() => attach(selection)}>{t.attach}</button>}
    <dialog ref={confirm} aria-labelledby="close-terminal">
      <h2 id="close-terminal">{t.close}</h2>
      <p>{t.confirm}</p>
      <div className="form-buttons">
        <button onClick={() => confirm.current?.close()}>{t.cancel}</button>
        <button className="danger" onClick={() => { confirm.current?.close(); void change("close"); }}>{t.close}</button>
      </div>
    </dialog>
  </section>;
}
