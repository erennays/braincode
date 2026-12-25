import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import inventory from "../THIRD_PARTY.md?raw";
import { copy } from "./copy";
import { getHost, type HostInfo } from "./host";
import { parsePreference, resolveLanguage } from "./language";
import "./style.css";

const repository = "https://github.com/erennays/braincode";
const languageKey = "braincode.language";
const components = inventory.split("\n").filter(line => /^\| (CI|npm|Cargo|System) /.test(line))
  .map(line => line.split(" | ").slice(1).map(value => value.replace(/ \|$/, "")));

const paths = {
  globe: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c6 5 6 15 0 20-6-5-6-15 0-20Z",
  host: "M3 4h18v13H3zM12 17v4m-5 0h10M7 8l2 2-2 2m5 0h4",
  refresh: "M20 10a8 8 0 1 0-.5 6M20 4v6h-6",
  link: "M6 18 18 6M7 6h11v11",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3M12 15v2",
  close: "M6 6l12 12M6 18 18 6",
};

function Icon({ name }: { name: keyof typeof paths }) {
  return <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>;
}

function Landscape() {
  return (
    <svg className="landscape" aria-hidden="true" viewBox="0 0 540 235" preserveAspectRatio="none">
      <defs>
        <linearGradient id="ridge" x1="0%" x2="100%" y1="80%" y2="20%">
          <stop stopColor="#f09771" stopOpacity="0" />
          <stop offset=".55" stopColor="#ff9863" />
          <stop offset="1" stopColor="#ffcca3" />
        </linearGradient>
      </defs>
      <g stroke="url(#ridge)" fill="none" strokeWidth="1.25">
        {Array.from({ length: 44 }, (_, n) => (
          <path key={n} d={`M0 ${102 + n * 4} C135 ${280 - n * 4} 205 ${-50 + n * 8} 313 ${74 + n * 3} S490 ${108 - n * 2} 565 ${-35 + n * 5}`} />
        ))}
      </g>
    </svg>
  );
}

type Text = typeof copy.en;

function Notices({ text }: { text: Text }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const results = components.filter(row => row.join(" ").toLowerCase().includes(query.toLowerCase().trim()));
  return (
    <>
      <button onClick={() => dialog.current?.showModal()}>{text.notices}</button>
      <dialog ref={dialog} aria-labelledby="notices" onClose={() => setQuery("")}>
        <div className="row">
          <h2 id="notices">{text.notices}</h2>
          <button aria-label={text.close} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        </div>
        <input type="search" placeholder={text.search} aria-label={text.search}
          value={query} onChange={event => setQuery(event.target.value)} />
        <div className="results" tabIndex={0}>
          {results.length === 0 && <p>{text.empty}</p>}
          {results.map(([name, version, license]) => (
            <div key={name + version}><b>{name}</b> <code>{version}</code><small>{license}</small></div>
          ))}
        </div>
        <a href="/notices.txt" target="_blank" rel="noreferrer">NOTICES.txt <Icon name="link" /></a>
      </dialog>
    </>
  );
}

function Host({ text }: { text: Text }) {
  const [host, setHost] = useState<HostInfo | null>();
  async function refresh() {
    setHost(undefined);
    try {
      setHost(await getHost());
    } catch {
      setHost(null);
    }
  }
  useEffect(() => { void refresh(); }, []);
  const status = host === undefined ? "checking" : host ? "online" : "offline";
  const platforms: Record<string, string> = { linux: "Linux", windows: "Windows", macos: "macOS" };
  return (
    <section className="panel" aria-labelledby="local-host">
      <div className="row">
        <h2 id="local-host"><Icon name="host" />{text.host}</h2>
        <span role="status" className={status}>{text[status]}</span>
      </div>
      {host === null ? <p role="alert">{text.noConnection}</p> : (
        <dl>
          <div><dt>{text.platform}</dt><dd>{host ? platforms[host.platform] ?? host.platform : "—"}</dd></div>
          <div><dt>{text.architecture}</dt><dd>{host?.architecture ?? "—"}</dd></div>
          <div><dt>{text.version}</dt><dd>{host ? "v" + host.version : "—"}</dd></div>
        </dl>
      )}
      <div className="row actions">
        <small><Icon name="lock" />{text.local}</small>
        <button className="refresh" disabled={host === undefined} onClick={refresh}>
          <Icon name="refresh" />{host === null ? text.retry : text.refresh}
        </button>
      </div>
    </section>
  );
}

function storedPreference() {
  try { return parsePreference(localStorage.getItem(languageKey)); }
  catch { return "auto" as const; }
}

function App() {
  const [preference, setPreference] = useState(storedPreference);
  const [languages, setLanguages] = useState(navigator.languages);
  const language = resolveLanguage(preference, languages);
  const text = copy[language];
  useEffect(() => {
    const update = () => setLanguages(navigator.languages);
    window.addEventListener("languagechange", update);
    return () => window.removeEventListener("languagechange", update);
  }, []);
  useEffect(() => { document.documentElement.lang = language; }, [language]);

  return (
    <>
      <header><div className="row">
        <strong>BrainCode</strong>
        <label><Icon name="globe" />
          <select aria-label={text.language} value={preference} onChange={event => {
            const next = parsePreference(event.target.value);
            setPreference(next);
            try { localStorage.setItem(languageKey, next); }
            catch { /* Keep the selection in memory when storage is blocked. */ }
          }}>
            <option value="auto">{text.automatic}</option>
            <option value="en">English</option>
            <option value="tr">Türkçe</option>
          </select>
        </label>
      </div></header>
      <main>
        <div className="hero">
          <Landscape />
          <h1>{text.welcome}</h1>
          <p>{text.subtitle}</p>
        </div>
        <Host text={text} />
        <footer>
          <a href={repository} target="_blank" rel="noreferrer">{text.project}<Icon name="link" /></a>
          <a href={repository + "/issues/new"} target="_blank" rel="noreferrer">{text.report}<Icon name="link" /></a>
          <Notices text={text} />
        </footer>
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
