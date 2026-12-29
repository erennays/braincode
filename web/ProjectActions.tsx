import { useState } from "react";
import type { Run } from "./Dialogs";
import { Icon } from "./Icon";
import type { Language } from "./language";
import type { ProjectAction } from "./workspaceApi";
import { workspaceCopy } from "./workspaceCopy";

const kinds = ["play", "test", "check", "sliders", "build", "bug"] as const;
type Kind = typeof kinds[number];
const copy = {
  en: {
    name: "Name", command: "Command", example: "For example npm test", icon: "Icon", remove: "Remove",
    hint: "Runs in a terminal inside the working folder, with your system permissions.",
    play: "Run", test: "Test", check: "Check", sliders: "Configure", build: "Build", bug: "Debug",
  },
  tr: {
    name: "Ad", command: "Komut", example: "Örneğin npm test", icon: "Simge", remove: "Kaldır",
    hint: "Çalışma klasöründeki bir terminalde, senin sistem yetkilerinle çalışır.",
    play: "Çalıştır", test: "Test", check: "Denetle", sliders: "Ayarla", build: "Derle", bug: "Hata ayıkla",
  },
};
export const actionIcon = (name: string): Kind => kinds.find(kind => kind === name) ?? "play";

export function ActionForm({ language, action, run, busy }: { language: Language; action?: ProjectAction; run: Run; busy: boolean }) {
  const t = copy[language];
  const w = workspaceCopy[language];
  const [icon, pick] = useState(actionIcon(action?.icon ?? "play"));
  return <form onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void run({ type: "saveCommand", id: action?.id ?? null, name: String(form.get("name")), icon, command: String(form.get("command")) });
  }}>
    <label htmlFor="action-name">{t.name}</label>
    <input id="action-name" name="name" required maxLength={100} defaultValue={action?.name} />
    <label htmlFor="action-command">{t.command}</label>
    <input id="action-command" name="command" required maxLength={2000} placeholder={t.example} defaultValue={action?.command}
      autoComplete="off" autoCapitalize="off" spellCheck={false} className="command-line" />
    <small>{t.hint}</small>
    <div className="action-icons" role="group" aria-label={t.icon}>
      {kinds.map(kind => <button key={kind} type="button" className="square" title={t[kind]} aria-label={t[kind]} aria-pressed={icon === kind}
        onClick={() => pick(kind)}><Icon name={kind} /></button>)}
    </div>
    <div className="form-buttons">
      {action && <button type="button" className="danger" disabled={busy} onClick={() => void run({ type: "removeCommand", id: action.id })}>{t.remove}</button>}
      <button className="primary" disabled={busy}>{w.save}</button>
    </div>
  </form>;
}
