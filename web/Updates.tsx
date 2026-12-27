import { useEffect, useState } from "react";
import { readDevice, writeDevice } from "./device";
import { checkRelease } from "./host";
import { canInstall, installUpdate } from "./WindowControls";
import { Icon } from "./Icon";
import type { Language } from "./language";

const copy = {
  en: {
    install: "Install update", confirm: "Download and install", cancel: "Cancel",
    warning: "Save your work and finish running tasks first. Windows will close BrainCode. Linux may ask for administrator approval.",
    installing: "Downloading, verifying and installing… Keep BrainCode open.",
    installed: "Update installed. Close and reopen BrainCode.",
    unavailable: "No matching update package was found. Check again or use the downloads page.",
    downloadError: "Download or signature verification failed. Nothing was installed.",
    installError: "Installation was canceled or failed. Retry or use the downloads page.",
    check: "Check for updates", checking: "Checking GitHub…", auto: "Check GitHub when BrainCode starts",
    current: "BrainCode is up to date.", unpublished: "No stable release is available yet.",
    failed: "Could not check GitHub. Try again later.", available: "New version", download: "View downloads", dismiss: "Dismiss",
  },
  tr: {
    install: "Güncellemeyi yükle", confirm: "İndir ve kur", cancel: "Vazgeç",
    warning: "Önce çalışmalarını kaydet ve çalışan işleri bitir. Windows’ta BrainCode kapanacak. Linux’ta yönetici onayı istenebilir.",
    installing: "Paket indiriliyor, doğrulanıyor ve kuruluyor… BrainCode’u açık tut.",
    installed: "Güncelleme kuruldu. BrainCode’u kapatıp yeniden aç.",
    unavailable: "Uygun güncelleme paketi bulunamadı. Tekrar kontrol et veya indirme sayfasını kullan.",
    downloadError: "İndirme veya imza doğrulaması başarısız oldu. Paket kurulmadı.",
    installError: "Kurulum iptal edildi veya başarısız oldu. Tekrar dene veya indirme sayfasını kullan.",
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
  const [install, setInstall] = useState<"installing" | "installed" | "unavailable" | "downloadError" | "installError">();
  const [confirm, setConfirm] = useState(false);
  const locked = install === "installing" || install === "installed";
  async function apply(version: string) {
    setConfirm(false);
    setInstall("installing");
    try {
      await installUpdate(version);
      setInstall("installed");
    } catch (error) {
      setInstall(error === "check" ? "unavailable" : error === "download" ? "downloadError" : "installError");
    }
  }
  async function check() {
    setConfirm(false);
    setInstall(undefined);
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
      <button className="secondary" disabled={locked || result === "checking"} onClick={check}>
        <Icon name="refresh" />{result === "checking" ? t.checking : t.check}
      </button>
      <div role="status">{typeof result === "string" && result !== "checking" ? t[result] : link}</div>
      {install && <div role="status">{t[install]}</div>}
      {version && canInstall() && !locked && (confirm ? <>
        <div>{t.warning}</div>
        <button className="primary" onClick={() => apply(version)}>{t.confirm} · v{version}</button>
        <button className="secondary" onClick={() => setConfirm(false)}>{t.cancel}</button>
      </> : <button className="secondary" onClick={() => setConfirm(true)}>{t.install}</button>)}
      <label><input type="checkbox" checked={auto} onChange={event => {
        setAuto(event.target.checked);
        writeDevice("checkUpdates", event.target.checked);
      }} />{t.auto}</label>
    </section>,
    notice: locked ? <div className="release-notice" role="status">{t[install]}</div> : version && version !== dismissed && <div className="release-notice" role="status">
      {link}
      <button className="square" aria-label={t.dismiss} onClick={() => {
        dismiss(version);
        writeDevice("dismissedVersion", version);
      }}><Icon name="close" /></button>
    </div>,
  };
}
