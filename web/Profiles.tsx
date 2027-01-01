import { useEffect, useState } from "react";
import { post, type Project, type Provider } from "./workspaceApi";
import { agentNotice } from "./agentCopy";
import { providers, providerNames } from "./agents";
import { ProviderLogo } from "./Logo";
import type { Language } from "./language";

export type Profile = { fallbacks?: Record<number,string>; issue?: string | null; quota?: string; executable?: string | null; id: string; provider: Provider; name: string; enabled: boolean; all: boolean; projects: number[]; version: number; config: number };
export const profileKey = (p: Profile) => p.config > 1 ? p.id + "@" + p.config : p.id;
export const eligible = (p: Profile, project: number) => p.enabled && (p.all || p.projects.includes(project));
// A lone profile that is already in use needs no picker. Any other one must stay reachable.
export function profileChoices(rows: Profile[], provider: Provider, current: string) {
  const own = rows.filter(p => p.provider === provider);
  return own.length === 1 && profileKey(own[0]!) === current ? [] : own;
}
export const listProfiles = () => post<Profile[]>("profiles", { type: "list" });

export function Profiles({ language, projects }: { language: Language; projects: Project[] }) {
  const tr = language === "tr";
  const [rows, set] = useState<Profile[]>([]);
  const [form, edit] = useState<Profile>();
  const [error, fail] = useState(false);
  const [busy, lock] = useState(false);
  async function run(input: object) {
    lock(true);
    fail(false);
    try {
      set(await post<Profile[]>("profiles", input));
      edit(undefined);
    } catch { fail(true); }
    finally { lock(false); }
  }
  useEffect(() => { void run({ type: "list" }); }, []);
  const draft = !!form && !rows.includes(form) && !!(form.name || form.executable);
  return <div data-draft={draft}>
    <fieldset disabled={busy} className="settings-form">
      <small>{tr ? "Aynı başlatıcıyı kullanan profiller CLI girişini ve kotayı paylaşabilir. Farklı bir dosya seçmek ayrı hesap açmaz." : "Profiles using the same launcher may share a CLI login and allowance. Selecting another executable does not create an account."}</small>
      {error && <p role="alert">{tr ? "İşlem başarısız. Adı kontrol et veya listeyi yenile." : "Operation failed. Check the name or refresh."}</p>}
      {!form ? <>
        {!!rows.length && <div className="set-group">{rows.map(p => <div className="profile" key={p.id}>
          <div className="row"><ProviderLogo provider={p.provider} />
            <span><b>{p.name === providerNames[p.provider] ? p.name : providerNames[p.provider] + " · " + p.name}{!p.enabled && (tr ? " (Kapalı)" : " (Disabled)")}</b>
              <small>{p.executable ? tr ? "Oturum izolasyonu doğrulanamadı" : "Session isolation unverified" : tr ? "Paylaşılan oturum" : "Shared session"}</small></span>
            <button className="secondary" aria-label={(tr ? "Düzenle · " : "Edit · ") + p.name} onClick={() => edit(p)}>{tr ? "Düzenle" : "Edit"}</button></div>
          {projects.filter(j => eligible(p,j.id)).map(j => {
            const targets = rows.filter(q => q.provider === p.provider && q.quota !== p.quota && !q.issue && eligible(q,j.id));
            const saved = p.fallbacks?.[j.id];
            if (!saved && (!targets.length || p.issue)) return null;
            return <label key={j.id}>{j.name} · {tr ? "Tercih edilen yedek (onay gerekir)" : "Preferred fallback (confirmation required)"}
              <select value={saved ?? ""} onChange={e => void run({type:"fallback", project:j.id, source:profileKey(p), target:e.target.value || null})}>
                <option value="">{tr ? "Yok" : "None"}</option>
                {saved && !targets.some(q => profileKey(q) === saved) && <option disabled value={saved}>{tr ? "Kullanılamıyor" : "Unavailable"}</option>}
                {targets.map(q => <option key={q.id} value={profileKey(q)}>{q.name}</option>)}
              </select>
            </label>;
          })}
          {p.issue && <small>{agentNotice(language,p.issue)}</small>}
        </div>)}</div>}
        <button className="primary" onClick={() => edit({ id: "", provider: "codex", name: "", enabled: true, all: false, projects: [], version: 0, config: 1 })}>{tr ? "Profil ekle" : "Add profile"}</button>
      </> : <>
        <select aria-label={tr ? "Sağlayıcı" : "Provider"} disabled={!!form.id} value={form.provider} onChange={e => edit({...form, provider: e.target.value as Provider})}>
          {providers.map(p => <option key={p} value={p}>{providerNames[p]}</option>)}
        </select>
        <label>{tr ? "Profil adı" : "Profile name"}<input maxLength={80} value={form.name} onChange={e => edit({...form, name: e.target.value})}/></label>
        <label>{tr ? "Güvenilir CLI dosyasının tam yolu (isteğe bağlı)" : "Absolute trusted CLI executable path (optional)"}
          <input value={form.executable ?? ""} autoComplete="off" onChange={e => edit({...form, executable:e.target.value || null})}/>
        </label>
        <small>{tr ? "Boş bırakırsan mevcut başlatıcı kullanılır. Argüman veya parola girme. Değişiklik görevleri duraklatır ve yeniden güven onayı gerektirir." : "Leave blank for the existing launcher. No arguments or secrets. Changing it pauses tasks and requires fresh trust."}</small>
        <label><input type="checkbox" checked={form.enabled} onChange={() => edit({...form, enabled: !form.enabled})}/>{tr ? "Etkin" : "Enabled"}</label>
        <label><input type="checkbox" checked={form.all} onChange={() => edit({...form, all: !form.all, projects: []})}/>{tr ? "Tüm projeler (gelecekte oluşturulacaklar dahil)" : "All projects (including future projects)"}</label>
        {!form.all && projects.map(p => <label key={p.id}><input type="checkbox" checked={form.projects.includes(p.id)} onChange={e => edit({...form, projects: e.target.checked ? [...form.projects,p.id] : form.projects.filter(id => id !== p.id)})}/>{p.name}</label>)}
        <button className="primary" disabled={!form.name.trim() || (!form.id && !form.all && !form.projects.length)} onClick={() => run({type:"save",profile:form})}>{tr ? "Kaydet" : "Save"}</button>
        {form.id && form.id !== form.provider && <button onClick={() => {
          if (confirm(tr ? "Profil kaldırılsın mı? Geçmiş korunur, görevler duraklatılır." : "Remove profile? History stays and tasks pause.")) void run({type:"remove", id:form.id, version:form.version});
        }}>{tr ? "Profili kaldır" : "Remove profile"}</button>}
      </>}
      <button className="secondary" onClick={() => run({type:"list"})}>{form ? tr ? "Vazgeç" : "Cancel" : tr ? "Yeniden tara" : "Rescan"}</button>
    </fieldset>
  </div>;
}
