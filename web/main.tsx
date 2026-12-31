import { listenToTray } from "./WindowControls";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import inventory from "../THIRD_PARTY.md?raw";
import { copy } from "./copy";
import { getHost, type HostInfo } from "./host";
import { parsePreference, resolveLanguage, type Language } from "./language";
import "./style.css";
import { Icon } from "./Icon";
import { PairingPage } from "./Pairing";
import { Workspace } from "./Workspace";

const repository = "https://github.com/erennays/braincode";
const languageKey = "braincode.language";
const components = inventory.split("\n").filter(line => /^\| (CI|npm|Cargo|System) /.test(line))
  .map(line => line.split(" | ").slice(1).map(value => value.replace(/ \|$/, "")));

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
          <button className="square" aria-label={text.close} onClick={() => dialog.current?.close()}><Icon name="close" /></button>
        </div>
        <input autoFocus type="search" placeholder={text.search} aria-label={text.search}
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

function Host({ text, language, devices, folder }: { folder?: string; text: Text; language: Language; devices: () => void }) {
  const panel = useRef<HTMLDialogElement>(null);
  const [copied, copy] = useState(false);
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
  return <>
    <button className="host-button" title={folder ?? text.host} aria-label={text.host + " · " + text[status]}
      onClick={() => { copy(false); panel.current?.showModal(); void refresh(); }}>
      <span className={"dot " + status} /><span className="truncate">{host ? host.name || text.host : text[status]}</span><Icon name="down" />
    </button>
    <dialog className="panel" ref={panel} aria-labelledby="local-host">
      <div className="row">
        <h2 id="local-host"><Icon name="host" />{text.host}</h2>
        <button className="square" aria-label={text.close} onClick={() => panel.current?.close()}><Icon name="close" /></button>
      </div>
      <span className="status" role="status"><span className={"dot " + status} />{text[status]}</span>
      {host === null ? <p role="alert">{text.noConnection}</p> : (
        <dl>
          <div><dt>{text.platform}</dt><dd>{host ? platforms[host.platform] ?? host.platform : "—"}</dd></div>
          <div><dt>{text.architecture}</dt><dd>{host?.architecture ?? "—"}</dd></div>
          <div><dt>{text.version}</dt><dd>{host ? "v" + host.version : "—"}</dd></div>
        </dl>
      )}
      {folder && <div className="host-folder"><bdi dir="ltr">{folder}</bdi>
        <button onClick={() => navigator.clipboard.writeText(folder).then(() => copy(true), () => copy(false))}>
          <Icon name={copied ? "check" : "copy"} />{copied ? (language === "tr" ? "Kopyalandı" : "Copied") : (language === "tr" ? "Klasör yolunu kopyala" : "Copy folder path")}
        </button></div>}
      {host?.update && <p role="status">
        v{host.update.previous} → v{host.update.target} · {host.update.state === "verified"
          ? (language === "tr" ? "Doğrulandı" : "Verified")
          : host.update.state === "restored"
          ? (language === "tr" ? "Önceki sürüm yedekten çalışıyor. Güncel verilerin korundu. Önceki paketi yeniden kur." : "Running the previous version from backup. Current data was preserved. Reinstall the previous package.")
          : (language === "tr" ? "Güncelleme doğrulanamadı. Gerekirse önceki sürümü yeniden kur." : "Update unverified. Reinstall the previous version if needed.")}
        <br /><code>backups/{host.update.backup}</code>
      </p>}
      <div className="row actions">
        <small><Icon name="lock" />{text.local}</small>
        <button className="refresh" disabled={host === undefined} onClick={refresh}>
          <Icon name="refresh" />{host === null ? text.retry : text.refresh}
        </button>
      </div>
      <button className="devices" onClick={() => { panel.current?.close(); devices(); }}><Icon name="lock" />{text.devices}</button>
      <footer>
        <a href={repository} target="_blank" rel="noreferrer">{text.project}<Icon name="link" /></a>
        <a href={repository + "/issues/new"} target="_blank" rel="noreferrer">{text.report}<Icon name="link" /></a>
        <Notices text={text} />
      </footer>
    </dialog>
  </>;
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
  useEffect(() => listenToTray(language), [language]);
  useEffect(() => { document.documentElement.lang = language; }, [language]);

  if (location.pathname === "/pair") return <PairingPage language={language} />;

  return (
    <Workspace language={language} host={(devices, folder) => <Host folder={folder} text={text} language={language} devices={devices} />} languageControl={
        <label className="language"><Icon name="globe" />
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
          <Icon name="down" />
        </label>
    } />
  );
}

flushSync(() => createRoot(document.getElementById("root")!).render(<App />));
