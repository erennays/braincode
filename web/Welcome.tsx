import { useEffect, useState } from "react";
import { workspaceCopy } from "./workspaceCopy";
import { providerNames } from "./agents";
import type { Language } from "./language";
import { ProviderLogo } from "./Logo";
import { responsibility } from "./responsibility";
import { post, type AgentStatus, type ProviderReadiness } from "./workspaceApi";

const copy = {
  en: { title: "Welcome to BrainCode", lead: "Your coding agents in one window, on your own computer.", agents: "Agents on this computer",
    ready: "Found", missing: "Not found", again: "Check again", checking: "Checking…", failed: "The agents could not be checked.",
    none: "Install at least one agent, sign in to it in a terminal and check again.", project: "Start with a project folder" },
  tr: { title: "BrainCode’a hoş geldin", lead: "Kodlama ajanların tek pencerede, kendi bilgisayarında.", agents: "Bu bilgisayardaki ajanlar",
    ready: "Bulundu", missing: "Bulunamadı", again: "Yeniden bak", checking: "Bakılıyor…", failed: "Ajanlara bakılamadı.",
    none: "En az bir ajan kur, terminalde oturum aç ve yeniden bak.", project: "Bir proje klasörüyle başla" },
};

export function Welcome({ language, start }: { language: Language; start: () => void }) {
  const t = copy[language];
  const [found, set] = useState<ProviderReadiness[] | null>();
  function check() {
    set(undefined);
    post<AgentStatus>("agent", { project: 0, chat: 0, type: "rescan" }).then(status => set(status.providers), () => set(null));
  }
  useEffect(check, []);
  const agents = found?.filter(item => item.id !== "acp");
  return <div className="welcome">
    <img src="/braincode.png" alt="" /><h1>{t.title}</h1><p>{t.lead}</p>
    <div className="row"><h2>{t.agents}</h2><button type="button" disabled={found === undefined} onClick={check}>{found === undefined ? t.checking : t.again}</button></div>
    {found === null && <p role="alert">{t.failed}</p>}
    <ul>{agents?.map(({ id, install }) => <li key={id} data-found={install === "installed"}><ProviderLogo provider={id} />{providerNames[id]}
      <small>{install === "installed" ? t.ready : t.missing}</small></li>)}</ul>
    {agents && !agents.some(item => item.install === "installed") && <p>{t.none}</p>}
    <div className="row"><h2>{t.project}</h2><button className="standalone" onClick={start}>{workspaceCopy[language].standalone}</button></div>
    <p className="responsibility">{responsibility[language].full}</p>
  </div>;
}
