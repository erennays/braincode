import { useEffect, useState } from "react";
import { readDevice, writeDevice } from "./device";
import { checkRelease } from "./host";
import { Icon } from "./Icon";
import type { Language } from "./language";

const copy = {
  en: {
    check: "Check for updates", checking: "Checking GitHub…", auto: "Check GitHub when BrainCode starts",
    current: "BrainCode is up to date.", unpublished: "No stable release is available yet.",
    failed: "Could not check GitHub. Try again later.", available: "New version", download: "View downloads", dismiss: "Dismiss",
  },
  tr: {
    check: "Güncellemeleri kontrol et", checking: "GitHub kontrol ediliyor…", auto: "BrainCode açıldığında GitHub’ı kontrol et",
    current: "BrainCode güncel.", unpublished: "Henüz kararlı bir sürüm yayımlanmadı.",
    failed: "GitHub’a erişilemedi. Daha sonra tekrar dene.", available: "Yeni sürüm", download: "İndirme sayfası", dismiss: "Kapat",
  },
};

type Result = Awaited<ReturnType<typeof checkRelease>> | "checking" | "failed";

export function useUpdates(language: Language) {
  const t = copy[language];
  const [auto, setAuto] = useState(() => readDevice("checkUpdates") === true);
  const [result, setResult] = useState<Result>();
  const [dismissed, dismiss] = useState(() => readDevice("dismissedVersion"));
  async function check() {
    setResult("checking");
    try { setResult(await checkRelease()); }
    catch { setResult("failed"); }
  }
  useEffect(() => {
    if (readDevice("checkUpdates") === true) void check();
  }, []);
  const version = typeof result === "object" && result.version;
  const link = version && <a href="https://github.com/erennays/braincode/releases/latest" target="_blank" rel="noreferrer">
    {t.available} · v{version} — {t.download} <Icon name="link" />
  </a>;
  return {
    settings: <section className="updates">
      <button className="secondary" disabled={result === "checking"} onClick={check}>
        <Icon name="refresh" />{result === "checking" ? t.checking : t.check}
      </button>
      <div role="status">{typeof result === "string" && result !== "checking" ? t[result] : link}</div>
      <label><input type="checkbox" checked={auto} onChange={event => {
        setAuto(event.target.checked);
        writeDevice("checkUpdates", event.target.checked);
      }} />{t.auto}</label>
    </section>,
    notice: version && version !== dismissed && <div className="release-notice" role="status">
      {link}
      <button className="square" aria-label={t.dismiss} onClick={() => {
        dismiss(version);
        writeDevice("dismissedVersion", version);
      }}><Icon name="close" /></button>
    </div>,
  };
}
