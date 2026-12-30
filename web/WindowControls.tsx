import { Icon } from "./Icon";
import type { Language } from "./language";

type Shell = { invoke: (command: string, args?: Record<string, string | boolean>) => Promise<unknown> };
const shell = () => (window as { __TAURI_INTERNALS__?: Shell }).__TAURI_INTERNALS__;
export const isDesktop = () => typeof window !== "undefined" && !!shell();

export const canInstall = () => isDesktop() && (window as { __BRAINCODE_UPDATER__?: boolean }).__BRAINCODE_UPDATER__ === true;
export async function installUpdate(version: string) {
  const app = shell();
  if (!app || !canInstall()) throw new Error("Unsupported package");
  await app.invoke("install_update", { version });
}

const copy = {
  en: { close: "Close window", minimize: "Minimize", toggle_maximize: "Maximize or restore" },
  tr: { close: "Pencereyi kapat", minimize: "Simge durumuna küçült", toggle_maximize: "Büyüt veya geri al" },
};
const icons = { close: "close", minimize: "minimize", toggle_maximize: "maximize" } as const;

/** macOS keeps its native title bar. */
export function WindowControls({ language }: { language: Language }) {
  const app = shell();
  if (!app || navigator.platform.startsWith("Mac")) return null;
  return <div className="window-controls">
    {(["close", "minimize", "toggle_maximize"] as const).map(action =>
      <button key={action} type="button" title={copy[language][action]} aria-label={copy[language][action]}
        onClick={() => { void app.invoke("plugin:window|" + action); }}><Icon name={icons[action]} /></button>)}
  </div>;
}

export async function traySettings(options: { language?: Language; enabled?: boolean; action?: string } = {}) {
  const app = shell();
  if (!app) throw new Error("Desktop only");
  return await app.invoke("tray_settings", options) === true;
}

export function listenToTray(language: Language) {
  if (!isDesktop()) return;
  const tr = language === "tr";
  function explain() {
    alert(tr ? "BrainCode sistem tepsisinde çalışmaya devam edecek. Çıkmak için BrainCode simgesinden Tamamen kapat’ı seç."
      : "BrainCode will keep running in the system tray. To exit, choose Quit completely from the BrainCode icon.");
    void traySettings({action:"hide"});
  }
  function quit(event: Event) {
    const count = (event as CustomEvent<number>).detail;
    const ok = confirm(tr ? `${count} sohbette ajan çalışıyor. Çalışmayı durdurup BrainCode’u tamamen kapatmak istiyor musun?`
      : `Running conversations: ${count}. Stop work and quit BrainCode completely?`);
    void traySettings({action:ok ? "quit" : "cancel"});
  }
  window.addEventListener("braincode-explain", explain);
  window.addEventListener("braincode-quit", quit);
  void traySettings({language}).catch(() => {});
  return () => {
    window.removeEventListener("braincode-explain", explain);
    window.removeEventListener("braincode-quit", quit);
  };
}
