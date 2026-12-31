import { CardMenu } from "./CardMenu";
import { useEffect, useRef, useState } from "react";
import { readDevice, writeDevice } from "./device";
import { checkRelease, getHost, type HostInfo } from "./host";
import { canInstall, installUpdate } from "./WindowControls";
import { draftsSaved } from "./drafts";
import { Icon } from "./Icon";
import type { Language } from "./language";

const copy = {
  en: {
    install: "Install update", confirm: "Download and install", cancel: "Cancel",
    drafts: "Wait for drafts to save and resolve any conflicts before installing.",
    busy: "An agent, scheduled task or update is active. Wait for it to finish and retry.",
    storage: "Could not verify workspace safety. Installation blocked.",
    warning: "Save your work and finish running tasks first. Queues stay paused. Scheduled runs due during the update will be missed. BrainCode closes when the update is installed. Open it again to continue. Linux may ask for administrator approval.",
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
    drafts: "Kurulumdan önce taslakların kaydedilmesini bekle ve çakışmaları çöz.",
    busy: "Bir ajan, zamanlanmış görev veya güncelleme etkin. Bitince tekrar dene.",
    storage: "Çalışma alanı doğrulanamadı. Kurulum engellendi.",
    warning: "Önce çalışmalarını kaydet ve çalışan işleri bitir. Kuyruklar duraklatılmış kalır. Güncelleme sırasında zamanı gelen görevler atlanır. Güncelleme kurulunca BrainCode kapanır, devam etmek için yeniden aç. Linux’ta yönetici onayı istenebilir.",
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

export const updateVersion = (sidebar: boolean, result?: Result) => sidebar && typeof result === "object" ? result.version : undefined;

export function useUpdates(language: Language, sidebar: boolean) {
  const t = copy[language];
  const [outcome, setOutcome] = useState<HostInfo["update"]>();
  const [auto, setAuto] = useState(() => readDevice("checkUpdates") !== false);
  const [result, setResult] = useState<Result>();
  const [dismissed, dismiss] = useState(() => readDevice("dismissedVersion"));
  const [install, setInstall] = useState<"drafts" | "busy" | "storage" | "installing" | "installed" | "unavailable" | "downloadError" | "installError">();
  const [confirm, setConfirm] = useState(false);
  const locked = install === "installing" || install === "installed";
  async function apply(version: string) {
    setConfirm(false);
    if (!draftsSaved()) return setInstall("drafts");
    setInstall("installing");
    try {
      await installUpdate(version);
      setInstall("installed");
    } catch (error) {
      setInstall(error === "busy" || error === "storage" ? error : error === "check" ? "unavailable" : error === "download" ? "downloadError" : "installError");
    }
  }
  const generation = useRef(0);
  async function check() {
    generation.current++;
    setConfirm(false);
    setInstall(undefined);
    setResult("checking");
    try { setResult(await checkRelease()); }
    catch { setResult("failed"); }
  }
  useEffect(() => {
    void getHost().then(host => setOutcome(host.update)).catch(() => {});
  }, []);
  useEffect(() => {
    if (!auto) return;
    const controller = new AbortController();
    async function automatic() {
      const current = generation.current;
      try {
        const release = await checkRelease(controller.signal);
        if (!controller.signal.aborted && current === generation.current) setResult(release);
      } catch { /* Only a manual check reports network failures. */ }
    }
    void automatic();
    const timer = setInterval(automatic, 6 * 60 * 60 * 1000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [auto]);
  const blocked = outcome?.state === "probing" || outcome?.state === "blocked";
  const version = typeof result === "object" ? result.version : undefined;
  const available = (language === "tr" ? "Güncelleme var" : "Update available") + " · v" + version;
  const link = version && <a href="https://github.com/erennays/braincode/releases/latest" target="_blank" rel="noreferrer">
    {t.available} · v{version} — {t.download} <Icon name="link" />
  </a>;
  return {
    installing: install === "installing",
    button: updateVersion(sidebar, result) && version && <div className="update-button">
      <CardMenu label={available} icon="update">
        <strong>{available}</strong>
        <p>{t.warning}</p>
        {install && <p role="status">{t[install]}</p>}
        {canInstall() && !locked && <button data-stay className="primary" onClick={() => apply(version)}>{t.confirm}</button>}
        {link}
      </CardMenu>
    </div>,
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
    notice: !locked && outcome && (blocked || outcome.state === "restored" || outcome.state === "failed") ? <div className="release-notice" role="alert">
      <span>v{outcome.target} · {blocked
        ? (language === "tr" ? "Kurtarma doğrulanamadı. Veri klasörünü koru ve önceki paketi yeniden kur." : "Recovery could not be verified. Preserve the data folder and reinstall the previous package.")
        : outcome.state === "restored"
        ? (language === "tr" ? "Güncelleme geri alındı. Verilerin korundu. Önceki paketi yeniden kur." : "Update rolled back. Your data was preserved. Reinstall the previous package.")
        : (language === "tr" ? "Güncelleme tamamlanamadı. Ayarlardan tekrar deneyebilirsin." : "Update incomplete. Retry in Settings.")} · v{outcome.previous}</span>
      <button className="square" aria-label={t.dismiss} onClick={() => setOutcome(null)}><Icon name="close" /></button>
    </div> : locked ? <div className="release-notice" role="status">{t[install]}</div> : !sidebar && version && version !== dismissed && <div className="release-notice" role="status">
      {link}
      <button className="square" aria-label={t.dismiss} onClick={() => {
        dismiss(version);
        writeDevice("dismissedVersion", version);
      }}><Icon name="close" /></button>
    </div>,
  };
}
