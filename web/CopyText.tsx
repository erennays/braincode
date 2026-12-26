import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import type { Language } from "./language";

const labels = {
  en: { code: "Copy code", table: "Copy table", source: "Copy Markdown", link: "Copy link", copied: "Copied", manual: "Select and copy the text manually.", close: "Close" },
  tr: { code: "Kodu kopyala", table: "Tabloyu kopyala", source: "Markdown’ı kopyala", link: "Bağlantıyı kopyala", copied: "Kopyalandı", manual: "Metni seçip elle kopyalayabilirsin.", close: "Kapat" },
};

export function CopyText({ text, language, kind }: { text: string; language: Language; kind: "code" | "source" | "link" | "table" }) {
  const t = labels[language];
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState<string>();
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  useEffect(() => {
    if (manual === undefined) return;
    dialog.current?.showModal();
    dialog.current?.querySelector("textarea")?.select();
  }, [manual]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setManual(text);
    }
  }
  return <>
    <button type="button" className="copy-text" onClick={copy} title={t[kind]} aria-label={t[kind]}>
      <Icon name={copied ? "check" : "copy"} /><span aria-live="polite">{copied ? t.copied : t[kind]}</span>
    </button>
    {manual !== undefined && createPortal(<dialog className="copy-manual" ref={dialog} onClose={() => setManual(undefined)} aria-label={t[kind]}>
      <p>{t.manual}</p>
      <textarea readOnly aria-label={t[kind]} value={manual} dir="ltr" />
      <div className="form-buttons"><button type="button" onClick={() => dialog.current?.close()}>{t.close}</button></div>
    </dialog>, document.body)}
  </>;
}
