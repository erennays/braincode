import { useEffect, useId, useState, type KeyboardEvent, type SyntheticEvent } from "react";
import type { Language } from "./language";
import { post } from "./workspaceApi";

/** The unfinished file name after an @ that ends at the caret. */
export function mentionAt(text: string, caret: number) {
  const match = /(?:^|\s)@([^\s@"]*)$/.exec(text.slice(0, caret));
  return match ? { start: caret - match[1].length - 1, query: match[1] } : undefined;
}

export const mentionText = (path: string) => (/\s/.test(path) ? `@"${path}"` : "@" + path) + " ";

type Props = { project: number; chat?: number; folder: string; language: Language; draft: string; enabled: boolean; edit: (text: string) => void };

/** Lists the files of the working folder while a name is typed after @. */
export function useMention({ project, chat, folder, language, draft, enabled, edit }: Props) {
  const id = useId();
  const [caret, move] = useState<number>();
  const [closed, close] = useState<number>();
  const [index, highlight] = useState(0);
  const [found, setFound] = useState<{ query: string; paths: string[] | null }>();
  const at = enabled && caret !== undefined ? mentionAt(draft, caret) : undefined;
  const query = at && closed !== at.start ? at.query : undefined;
  useEffect(() => {
    if (query === undefined) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      // Without a name yet, the top level of the folder is the best guess.
      post<{ entries: { path: string; directory: boolean }[] }>("files", { project, chat, folder, path: "", hidden: false, query, names: !!query }, controller.signal)
        .then(view => setFound({ query, paths: view.entries.filter(entry => !entry.directory).map(entry => entry.path).slice(0, 20) }),
          () => { if (!controller.signal.aborted) setFound({ query, paths: null }); });
    }, 120);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, project, chat, folder]);
  const open = query !== undefined;
  const paths = open ? found?.paths ?? [] : [];
  const active = Math.min(index, paths.length - 1);
  useEffect(() => {
    if (open && active >= 0) document.getElementById(id + "-" + active)?.scrollIntoView({ block: "nearest" });
  }, [open, active, id]);

  function choose(path: string) {
    if (!at) return;
    const text = mentionText(path);
    const next = at.start + text.length;
    const rest = draft.slice(at.start + 1 + at.query.length);
    const field = document.querySelector<HTMLTextAreaElement>(`textarea[aria-controls="${CSS.escape(id)}"]`);
    edit(draft.slice(0, at.start) + text + rest.replace(/^ /, ""));
    move(next);
    requestAnimationFrame(() => field?.setSelectionRange(next, next));
  }

  function keyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!open || event.nativeEvent.isComposing || event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) return false;
    if (event.key === "Escape") close(at!.start);
    else if (found?.query !== query) {
      // A quick Enter must not send the message with half a file name.
      if (event.key !== "Enter" && event.key !== "Tab") return false;
    } else if (active < 0) return false;
    else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      highlight((active + (event.key === "ArrowDown" ? 1 : -1) + paths.length) % paths.length);
    } else if (event.key === "Enter" || event.key === "Tab") choose(paths[active]);
    else return false;
    event.preventDefault();
    event.stopPropagation();
    return true;
  }

  return {
    open, keyDown,
    select: (event: SyntheticEvent<HTMLTextAreaElement>) => {
      const { selectionStart, selectionEnd } = event.currentTarget;
      move(selectionStart === selectionEnd ? selectionStart : undefined);
    },
    change: () => { highlight(0); close(undefined); },
    leave: () => move(undefined),
    input: open ? { "aria-controls": id, "aria-autocomplete": "list" as const, "aria-activedescendant": active >= 0 ? id + "-" + active : undefined } : {},
    menu: open && <div className="slash-menu mention-menu" onMouseDown={e => e.preventDefault()}>
      <div role="listbox" id={id} aria-label={language === "tr" ? "Dosyalar" : "Files"}>
        {paths.map((path, i) => <button key={path} type="button" role="option" aria-selected={active === i} id={id + "-" + i} tabIndex={-1}
          onClick={() => choose(path)}><b className="truncate">{path.split("/").at(-1)}</b><small className="truncate">{path.split("/").slice(0, -1).join("/")}</small></button>)}
      </div>
      {!paths.length && <small role="status">{found?.query !== query ? language === "tr" ? "Aranıyor…" : "Searching…"
        : found.paths ? language === "tr" ? "Eşleşen dosya yok." : "No matching files." : language === "tr" ? "Dosyalar okunamadı." : "Could not read the files."}</small>}
    </div>,
  };
}
