import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ProjectBadge } from "./Badge";
import { isDesktop } from "./WindowControls";
import { standalone } from "./standalone";
import { pickerProjects } from "./pickerProjects";
import type { Color } from "./projectColors";
import { ago } from "./ago";
import { Icon } from "./Icon";
import type { Language } from "./language";
import { fold, searchSettings, sections, settings, type Setting } from "./settingsIndex";
import { displayKeys, keysOf, shortcutOf, type Shortcut } from "./shortcuts";
import { post, searchMessages, type Chat, type MessageHit, type Project } from "./workspaceApi";
import "./palette.css";

const copy = {
  en: {
    title: "Command palette", find: "Search or type a command", file: "Type part of a file name", none: "No matches found.", loading: "Searching…",
    actions: "Actions", chats: "Conversations", recent: "Recent conversations", projects: "Projects", settings: "Settings", messages: "In messages", files: "Files",
    failed: "Search failed. Try again.", limited: "Showing the first matches. Type more to narrow the search.", hint: "Searches names in",
  },
  tr: {
    title: "Komut paleti", find: "Ara ya da komut yaz", file: "Dosya adının bir parçasını yaz", none: "Sonuç bulunamadı.", loading: "Aranıyor…",
    actions: "Eylemler", chats: "Sohbetler", recent: "Son sohbetler", projects: "Projeler", settings: "Ayarlar", messages: "Mesajlarda", files: "Dosyalar",
    failed: "Arama yapılamadı. Tekrar dene.", limited: "İlk eşleşmeler gösteriliyor. Daraltmak için biraz daha yaz.", hint: "Adların arandığı klasör:",
  },
};

export const sources = [
  { id: "createProject", icon: "add", en: ["New project", "Start a new Git repository from a name"], tr: ["Yeni proje", "Bir adla yeni bir Git reposu oluştur"] },
  { id: "add", icon: "folder", en: ["Local folder", "Choose a folder on disk"], tr: ["Yerel klasör", "Diskten bir klasör seç"] },
  { id: "group", icon: "layers", en: ["New conversation group (shared folder)", "Keep separate conversations in an existing folder"], tr: ["Yeni sohbet grubu (paylaşımlı klasör)", "Mevcut bir klasörde ayrı bir sohbet grubu oluştur"] },
  { id: "url", icon: "link", en: ["Git URL", "Clone a remote address"], tr: ["Git URL’si", "Uzak bir adresten klonla"] },
  { id: "github", icon: "branch", en: ["GitHub repository", "Clone from owner/repo"], tr: ["GitHub reposu", "owner/repo ile klonla"] },
] as const;
export type Source = typeof sources[number]["id"];

export type Command = { id: string; name: string; words?: string; keys?: Shortcut; run: () => void };
type Item = { number?: number; id: string; label: ReactNode; detail?: string; keys?: string; run: () => void };
type Found = { files: boolean; query: string } & ({ items: Item[]; more: boolean } | { failed: true });

export type PaletteProps = {
  sourcesMode: boolean; source: (value: Source) => void; picker: boolean; accents: Record<number, Color>; newChat: (id: number) => void; add: () => void; back: () => void;
  initial: string; remember: (query: string) => void;
  language: Language; files: boolean; commands: Command[]; chats: Chat[]; projects: Project[]; project?: Project; current?: number;
  close: () => void; setFiles: (on: boolean) => void;
  select: (project: number, chat: number | null) => void; openHit: (hit: MessageHit) => void;
  openSetting: (key: Setting) => void; openFile: (path: string) => void;
};

export function Palette(props: PaletteProps) {
  const { language, sourcesMode, files, commands, chats, projects, project, close } = props;
  const picker = props.picker || sourcesMode;
  const t = copy[language];
  const tr = language === "tr";
  const back = tr ? "Geri" : "Back";
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState(props.initial);
  const [at, move] = useState(0);
  const [found, setFound] = useState<Found>();
  const [now] = useState(() => Date.now() / 1000);
  const words = fold(query).split(/\s+/).filter(Boolean);
  const needle = query.trim();
  const names = new Map(projects.map(item => [item.id, item.name]));

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    element.querySelector("input")?.focus();
    return () => element.close();
  }, []);
  useEffect(() => {
    if (picker || !needle || (files && !project)) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        if (files) {
          const view = await post<{ entries: { path: string }[]; limited: boolean }>("files", { project: project!.id, chat: project!.chat,
            folder: project!.folder, path: "", hidden: false, query: needle, names: true }, controller.signal);
          setFound({ files, query: needle, more: view.limited, items: view.entries.map(({ path }) => ({
            id: "f" + path, label: path.split("/").at(-1), detail: path.split("/").slice(0, -1).join("/"), run: () => props.openFile(path),
          })) });
        } else {
          const page = await searchMessages(needle, language, controller.signal);
          setFound({ files, query: needle, more: page.more, items: page.hits.map(hit => ({
            id: "m" + hit.id, label: <>{hit.before}<mark>{hit.matched}</mark>{hit.after}</>,
            detail: chats.find(chat => chat.id === hit.chat)?.title, run: () => props.openHit(hit),
          })) });
        }
      } catch { if (!controller.signal.aborted) setFound({ files, query: needle, failed: true }); }
    }, files ? 120 : 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [needle, files, language, picker]);

  /** Names that start with the typed text come first. */
  function pick<T>(items: T[], name: (item: T) => string, extra: (item: T) => string = () => "") {
    if (!words.length) return items;
    return items.map(item => {
      const own = fold(name(item));
      const all = own + " " + fold(extra(item));
      return { item, rank: !words.every(word => all.includes(word)) ? 3 : own.startsWith(words[0]) ? 0 : own.includes(words[0]) ? 1 : 2 };
    }).filter(row => row.rank < 3).sort((a, b) => a.rank - b.rank).map(row => row.item);
  }
  const chatItem = (chat: Chat): Item => ({
    id: "c" + chat.id, label: chat.title, run: () => props.select(chat.project, chat.id),
    detail: [names.get(chat.project), chat.activity ? ago(chat.activity, now, language) : ""].filter(Boolean).join(" · "),
  });
  const remote = found?.query === needle && found.files === files ? found : undefined;
  const results = remote && "items" in remote ? remote.items : [];
  const groups: { name: string; items: Item[] }[] = [];
  if (sourcesMode) {
    groups.push({ name: tr ? "Kaynaklar" : "Sources", items: pick([...sources], s => s[language][0], s => s[language][1]).map(s => ({
      id: s.id, label: <span className="picker-item"><Icon name={s.icon} /><span className="truncate">{s[language][0]}
        <small className="truncate">{s[language][1]}</small></span></span>, run: () => props.source(s.id),
    })) });
  } else if (picker) {
    let number = 0;
    const rows = pickerProjects(projects, project?.id, query, language).map((p): Item => {
      const empty = p.id === standalone;
      if (!empty) number++;
      return {
        id: "project-" + p.id, number: !empty && number <= 9 && isDesktop() ? number : undefined,
        keys: empty ? "standalone" : undefined,
        label: <span className="picker-item">
          {empty ? <Icon name="chat" /> : <ProjectBadge id={p.id} name={p.name} color={props.accents[p.id]} />}
          <span className="truncate">{p.name}
            {!empty && <small className="truncate">{p.id === project?.id && (tr ? "Geçerli · " : "Current · ")}{p.folder}</small>}
          </span>
          {p.pinned && <Icon name="pin" />}
        </span>, run: () => props.newChat(p.id),
      };
    });
    const add = tr ? "Proje ekle" : "Add project";
    if (!projects.some(p => !p.archived && p.id !== standalone) && fold(add).includes(fold(needle))) {
      rows.push({ id: "add", label: <span className="picker-item"><Icon name="add" />{add}</span>, run: props.add });
    }
    groups.push({ name: t.projects, items: rows });
  } else if (files) groups.push({ name: t.files, items: needle ? results : [] });
  else {
    const actions = { name: t.actions, items: pick(commands, item => item.name, item => item.words ?? "").map(item => ({ ...item, keys: item.keys ?? item.id, label: item.name })) };
    const recent = [...chats].sort((a, b) => b.activity - a.activity || b.id - a.id);
    if (!needle) groups.push({ name: t.recent, items: recent.filter(chat => chat.id !== props.current).slice(0, 5).map(chatItem) }, actions);
    else groups.push(actions, { name: t.chats, items: pick(recent, chat => chat.title).slice(0, 8).map(chatItem) },
      { name: t.projects, items: pick(projects, item => item.name).slice(0, 5).map(item => ({ id: "p" + item.id, label: item.name, detail: item.folder, run: () => props.select(item.id, null) })) },
      { name: t.settings, items: searchSettings(needle).slice(0, 6).map(key => ({
        id: "s" + key, label: settings[key].name[language], detail: sections.find(item => item.id === settings[key].in)!.title[language], run: () => props.openSetting(key),
      })) },
      { name: t.messages, items: results });
  }
  const items = groups.flatMap(group => group.items);
  const active = Math.min(at, items.length - 1);
  useEffect(() => {
    dialog.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [active, files]);

  function run(item?: Item) {
    if (!item) return;
    if (!picker && !files && !item.keys && needle.length >= 2) props.remember(needle);
    close();
    // Closing gives the focus back first, so an action can move it afterwards.
    setTimeout(item.run);
  }
  function goBack() {
    setQuery("");
    move(0);
    props.back();
    dialog.current?.querySelector("input")?.focus();
  }
  let index = -1;
  return <dialog className={picker ? "palette project-picker" : "palette"} ref={dialog} aria-label={files ? t.files : t.title}
    onCancel={event => { event.preventDefault(); close(); }} onClose={close}
    onPointerDown={event => { if (event.target === dialog.current) close(); }}>
    <div className="palette-box">
      <div className="palette-input">{picker ? <button className="square" aria-label={back} onClick={goBack}><Icon name="left" /></button> : <Icon name={files ? "file" : "search"} />}
        <input role="combobox" aria-expanded="true" aria-controls={id} aria-autocomplete="list" aria-activedescendant={items[active] && id + items[active].id}
          autoFocus autoComplete="off" spellCheck={false} maxLength={files ? 128 : 256} value={query} placeholder={picker ? (tr ? "Ara…" : "Search…") : files ? t.file : t.find} aria-label={files ? t.file : t.find}
          onChange={event => { setQuery(event.target.value); move(0); }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            const shortcut = shortcutOf(event);
            if (picker && event.key === "Backspace" && !query) { event.preventDefault(); goBack(); return; }
            if (props.picker && shortcut === "standalone") { event.preventDefault(); close(); setTimeout(() => props.newChat(standalone)); return; }
            if (props.picker && isDesktop() && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && /^[1-9]$/.test(event.key)) {
              event.preventDefault();
              run(items.find(item => item.number === Number(event.key)));
              return;
            }
            const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
            if (shortcut === "palette" || shortcut === "file") {
              event.preventDefault();
              if (files === (shortcut === "file") || (shortcut === "file" && !project)) close();
              else { props.setFiles(!files); move(0); }
            } else if (step && !event.altKey && items.length) {
              event.preventDefault();
              move((active + step + items.length) % items.length);
            } else if (event.key === "Enter") {
              event.preventDefault();
              run(items[active]);
            }
          }} />
      </div>
      <div className="palette-list" id={id} role="listbox" aria-label={files ? t.files : t.title}>
        {groups.filter(group => group.items.length).map(group => <div key={group.name} role="group" aria-label={group.name}>
          <p aria-hidden="true">{group.name}</p>
          {group.items.map(item => {
            const place = ++index;
            return <div key={item.id} id={id + item.id} role="option" aria-selected={place === active}
              onPointerMove={() => { if (place !== active) move(place); }} onClick={() => run(item)}>
              <span className="truncate">{item.label}</span>
              {item.detail && <small className="truncate">{item.detail}</small>}
              {item.number && <kbd>{displayKeys("Mod " + item.number)}</kbd>}
              {item.keys && keysOf(item.keys) && <kbd>{keysOf(item.keys)}</kbd>}
            </div>;
          })}
        </div>)}
        {files && !needle ? <p>{t.hint} <bdi dir="ltr">{project?.folder}</bdi></p>
          : !picker && needle && !remote ? <p role="status">{t.loading}</p>
          : remote && "failed" in remote ? <p role="alert">{t.failed}</p>
          : !items.length ? <p role="status">{t.none}</p>
          : remote && "more" in remote && remote.more && <p>{t.limited}</p>}
      </div>
      {picker && <footer><span><kbd>↑</kbd> <kbd>↓</kbd> {tr ? "Gezin" : "Move"}</span>
        <span><kbd>Enter</kbd> {tr ? "Seç" : "Select"}</span><span><kbd>Backspace</kbd> {back}</span>
        <span><kbd>Esc</kbd> {tr ? "Kapat" : "Close"}</span></footer>}
    </div>
  </dialog>;
}
