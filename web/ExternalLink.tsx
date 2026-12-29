import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CopyText } from "./CopyText";
import type { Language } from "./language";

export function ExternalLink({ href, children, language }: { href: string; children: ReactNode; language: Language }) {
  const [asking, ask] = useState(false);
  const tr = language === "tr";
  const url = URL.canParse(href) ? new URL(href) : null;
  if (!url || !/^https:\/\//i.test(href) || url.username || url.password) return <>{children}</>;
  const address = url.href;
  if (url.origin === "https://github.com") return <a href={address} target="_blank" rel="noopener noreferrer" title={address}>{children}</a>;
  return <>
    <button type="button" className="outside" title={address} onClick={() => ask(true)}>{children}</button>
    {asking && createPortal(<dialog className="outside-dialog" aria-label={tr ? "Dış bağlantı" : "External link"}
      ref={node => { if (node && !node.open) { node.showModal(); node.querySelector("button")?.focus(); } }}
      onKeyDown={e => e.stopPropagation()} onClose={() => ask(false)}>
      <h3>{tr ? "Tarayıcıda açılsın mı?" : "Open in browser?"}</h3>
      <div dir="ltr">https://<strong>{url.host}</strong>{address.slice(url.origin.length)}</div>
      <form method="dialog">
        <button>{tr ? "İptal" : "Cancel"}</button>
        <CopyText text={address} kind="link" language={language} />
        <a className="primary" href={address} target="_blank" rel="noopener noreferrer" onClick={e => e.currentTarget.closest("dialog")?.close()}>{tr ? "Aç" : "Open"}</a>
      </form>
    </dialog>,document.body)}
  </>;
}
