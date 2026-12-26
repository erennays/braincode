import { Icon } from "./Icon";
import type { Language } from "./language";

type Shell = { invoke: (command: string) => Promise<unknown> };
const shell = () => (window as { __TAURI_INTERNALS__?: Shell }).__TAURI_INTERNALS__;
export const isDesktop = () => !!shell();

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
