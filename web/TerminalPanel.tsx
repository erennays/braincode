import { useEffect, useEffectEvent, useRef, useState } from "react";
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
    attach: "Add selection to draft", cancel: "Cancel", retry: "Refresh", split: "Split terminal", join: "Close split view",
  },
  tr: {
    shell: "Kabuk", open: "Terminal aç", hide: "Paneli gizle", clear: "Geçmişi temizle",
    close: "Terminali kapat", exit: "Kabuk kapandı", failed: "Terminale ulaşılamadı. Yeniden bağlanmak için paneli tekrar aç.",
    confirm: "Etkin terminal kapatılsın mı? Kabuk durur ve terminal geçmişi silinir.",
    start: "Kabuk bu projede senin sistem yetkilerinle çalışacak.",
    attach: "Seçimi taslağa ekle", cancel: "Vazgeç", retry: "Yenile", split: "Terminali böl", join: "Bölmeyi kapat",
  },
};

type Tab = { id: number; shell: string; number: number; name?: string | null };
type List = { tabs: Tab[]; shells: string[] };
type Page = { bytes: number[]; cursor: number; reset: boolean; more: boolean; eof: boolean };
type Props = {
  project: Project;
  language: Language;
  /** The bottom drawer has its own hide button. A panel tab does not need one. */
  hide?: () => void;
  /** Hidden terminals keep running on the host but stop asking for output. */
  visible?: boolean;
  /** Changes when a project command opened or reused a terminal. */
  stamp?: number;
  attach?: (value: string) => void;
};

function call<T>(project: Project, action: object) {
  return post<T>("terminal", { project: project.id, chat: project.chat, action });
}

const leaves = (event: Parameters<typeof shortcutOf>[0]) => ["terminal", "panel"].includes(String(shortcutOf(event)));


/** Remembers which terminals a project shows, for this window only. */
export function rememberTerminals(project: number, ids: number[]) {
  try { sessionStorage.setItem("braincode.terminal." + project, JSON.stringify(ids)); }
  catch { /* The session is still available in the tab list. */ }
}
function rememberedTerminals(project: number): number[] {
  try {
    const saved: unknown = JSON.parse(sessionStorage.getItem("braincode.terminal." + project) ?? "[]");
    return Array.isArray(saved) ? saved.filter(Number.isSafeInteger).slice(0, 2) : [];
  } catch { return []; }
}

function View({ project, id, language, visible, focused, focus, fail, attach }: {
  project: Project; id: number; language: Language; visible: boolean; focused: boolean;
  focus: () => void; fail: () => void; attach?: (value: string) => void;
}) {
  const t = copy[language];
  const [exited, setExited] = useState(false);
  const [selection, setSelection] = useState("");
  const shown = useRef(visible);
  const resume = useRef<() => void>(undefined);
  const mount = useRef<HTMLDivElement>(null);
  const failed = useEffectEvent(() => fail());
  const takesFocus = useEffectEvent(() => focused);
  useEffect(() => {
    shown.current = visible;
    if (visible) resume.current?.();
  }, [visible]);
  useEffect(() => {
    const element = mount.current;
    if (!element) return;
    let active = true;
    let cursor = 0;
    let timer: ReturnType<typeof setTimeout>;
    let writes = Promise.resolve();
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
    const fail = () => { if (active) failed(); };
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
          if (takesFocus() && !document.querySelector("dialog[open]")) term.focus();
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
  }, [id, project.id]);
  return <div className="terminal-pane" data-focused={focused} onFocusCapture={focus} onPointerDownCapture={focus}>
    <div ref={mount} className="terminal-view" onKeyDown={e => { if (!leaves(e)) e.stopPropagation(); }} />
    {exited && <small role="status">{t.exit}</small>}
    {attach && selection && <button className="attach-output" onClick={() => attach(selection)}>{t.attach}</button>}
  </div>;
}

export default function TerminalPanel({ project, language, hide, visible = true, stamp, attach }: Props) {
  const t = copy[language];
  const [list, setList] = useState<List>();
  const [shell, setShell] = useState("");
  /** One terminal, or two next to each other. */
  const [open, setOpen] = useState<number[]>([]);
  const [focused, focus] = useState(0);
  const [failed, setFailed] = useState(false);
  const [pending, setPending] = useState(false);
  const [retry, setRetry] = useState(0);
  const confirm = useRef<HTMLDialogElement>(null);
  const at = Math.min(focused, open.length - 1);
  const id = open[at];

  function show(ids: number[], pane: number) {
    setOpen(ids);
    focus(pane);
    rememberTerminals(project.id, ids);
  }
  useEffect(() => {
    let active = true;
    call<List>(project, { type: "list" }).then(result => {
      if (!active) return;
      setList(result);
      setShell(previous => previous || (result.shells[0] ?? ""));
      const saved = rememberedTerminals(project.id).filter(id => result.tabs.some(tab => tab.id === id));
      setOpen(saved.length ? saved : result.tabs.slice(0, 1).map(tab => tab.id));
      focus(0);
      setFailed(!result.shells.length);
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [project.id, retry, stamp]);

  function pick(tab: number) {
    const pane = open.indexOf(tab);
    if (pane >= 0) focus(pane);
    else show(open.length ? open.map((id, i) => i === at ? tab : id) : [tab], Math.max(at, 0));
  }
  async function change(type: "open" | "split" | "clear" | "close") {
    if (!list || pending) return;
    setPending(true);
    try {
      if (type === "open" || type === "split") {
        const tab = await call<Tab>(project, { type: "open", shell, folder: project.folder });
        setList({ ...list, tabs: [...list.tabs, tab] });
        if (type === "split") show([id, tab.id], 1);
        else show(open.length ? open.map((id, i) => i === at ? tab.id : id) : [tab.id], Math.max(at, 0));
      } else {
        await call(project, { type, id });
        if (type === "close") {
          const tabs = list.tabs.filter(tab => tab.id !== id);
          setList({ ...list, tabs });
          const rest = open.filter(item => item !== id);
          show(rest.length ? rest : tabs.slice(-1).map(tab => tab.id), 0);
        }
      }
      setFailed(false);
    } catch { setFailed(true); }
    finally { setPending(false); }
  }

  return <section className="terminal-panel" aria-label="Terminal">
    <div className="terminal-bar">
      <div className="terminal-tabs">
        {list?.tabs.map(tab => <button key={tab.id} aria-pressed={tab.id === id} data-shown={open.includes(tab.id)}
          disabled={pending} onClick={() => pick(tab.id)}>{tab.name ?? tab.shell + " " + tab.number}</button>)}
      </div>
      <select aria-label={t.shell} value={shell} onChange={e => setShell(e.target.value)}>
        {list?.shells.map(name => <option key={name}>{name}</option>)}
      </select>
      <button className="square add-terminal" title={t.open} aria-label={t.open} disabled={!shell || pending}
        onClick={() => change("open")}><Icon name="add" /></button>
      {id && <>
        <button className="square split-terminal" title={open.length > 1 ? t.join : t.split} aria-label={open.length > 1 ? t.join : t.split}
          aria-pressed={open.length > 1} disabled={!shell || pending}
          onClick={() => open.length > 1 ? show([id], 0) : void change("split")}><Icon name="split" /></button>
        <button className="square clear-terminal" title={t.clear} aria-label={t.clear}
          disabled={pending} onClick={() => change("clear")}><Icon name="clear" /></button>
        <button className="square close-terminal" title={t.close} aria-label={t.close}
          disabled={pending} onClick={() => confirm.current?.showModal()}><Icon name="trash" /></button>
      </>}
      {hide && <button className="square hide-terminal" aria-label={t.hide} title={t.hide} onClick={hide}><Icon name="down" /></button>}
    </div>
    {failed && <div className="terminal-info" role="alert">{t.failed}
      <button onClick={() => { setFailed(false); setOpen([]); setRetry(retry + 1); }}>{t.retry}</button>
    </div>}
    {!id && list && !failed && <div className="terminal-intro">
      <code>{project.folder}</code><p>{t.start}</p>
      <button className="secondary" disabled={pending} onClick={() => change("open")}><Icon name="terminal" />{t.open}</button>
    </div>}
    {!!open.length && <div className="terminal-panes" data-split={open.length > 1}>
      {open.map((tab, i) => <View key={tab} project={project} id={tab} language={language} visible={visible}
        focused={i === at} focus={() => focus(i)} fail={() => setFailed(true)} attach={attach} />)}
    </div>}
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
