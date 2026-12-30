import { isDesktop, traySettings } from "./WindowControls";
import { useEffect, useState } from "react";
import type { Language } from "./language";
import { Row } from "./Settings";
import { post } from "./workspaceApi";

type Preferences = { awake: boolean; renew: boolean };

/** Kept by the host, because they matter while no window is open. */
export function HostPreferences({ language }: { language: Language }) {
  const [value, set] = useState<Preferences>();
  const [failed, fail] = useState(false);
  const send = (change: Partial<Preferences>) => post<Preferences>("preferences", change)
    .then(next => { set(next); fail(false); }, () => fail(true));
  useEffect(() => { void send({}); }, []);
  return <>
    {(["awake", "renew"] as const).map(name => <Row key={name} id={name} language={language}>
      <input id={"input-" + name} name={name} type="checkbox" checked={!!value?.[name]} disabled={!value}
        onChange={e => void send({ [name]: e.target.checked })} />
    </Row>)}
    {isDesktop() && <TrayPreference language={language} />}
    {failed && <small role="alert">{language === "tr" ? "Ayar okunamadı ya da kaydedilemedi. " : "The setting could not be read or saved. "}
      <button type="button" onClick={() => void send({})}>{language === "tr" ? "Tekrar dene" : "Retry"}</button></small>}
  </>;
}

function TrayPreference({ language }: { language: Language }) {
  const [enabled, set] = useState<boolean>();
  const [failed, fail] = useState(false);
  function sync(value?: boolean) {
    set(undefined);
    void traySettings({enabled:value}).then(next => { set(next); fail(false); }, () => fail(true));
  }
  useEffect(() => sync(), []);
  return <Row id="tray" language={language}>
    {failed ? <button type="button" onClick={() => sync()}>{language === "tr" ? "Tekrar dene" : "Retry"}</button>
      : <input id="input-tray" name="tray" type="checkbox" checked={enabled ?? true} disabled={enabled === undefined}
          onChange={event => sync(event.target.checked)} />}
  </Row>;
}
