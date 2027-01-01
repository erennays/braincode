import { createPortal } from "react-dom";
import { accessHelp, agentCopy } from "./agentCopy";
import { providerCapabilities, providerNames } from "./agents";
import { ProviderLogo } from "./Logo";
import type { Language } from "./language";
import type { Access, AgentStatus, Provider } from "./workspaceApi";

export function TrustFolder({ language, agent, provider, name, executable, folder, access, sending, disabled, accept, close }: {
  language: Language; agent?: AgentStatus; provider: Provider; name?: string; executable?: string | null; folder: string;
  access: Access; sending: boolean; disabled: boolean; accept: () => void; close: () => void;
}) {
  const a = agentCopy[language];
  return createPortal(<dialog className="trust-dialog" aria-label={a.trustFolder}
    ref={node => { if (node && !node.open) { node.showModal(); node.querySelector<HTMLElement>(".primary")?.focus(); } }}
    onKeyDown={event => event.stopPropagation()} onClose={close}>
    <h2><ProviderLogo provider={provider} />{a.trustFolder}</h2>
    <code>{folder}</code>
    <small>{[...new Set([providerNames[provider], name])].filter(Boolean).join(" · ")}</small>
    {executable && <code>{executable}</code>}
    <p>{providerCapabilities(agent, provider)?.verifiedReadOnly !== "supported" ? a.trust : a.readerTrust} {accessHelp(language, provider, access)}</p>
    <div className="row">
      <button type="button" className="secondary" onClick={close}>{language === "tr" ? "Vazgeç" : "Cancel"}</button>
      <button type="button" className="primary" disabled={disabled} onClick={accept}>{sending ? a.trustSend : a.trustConnect}</button>
    </div>
  </dialog>, document.body);
}
