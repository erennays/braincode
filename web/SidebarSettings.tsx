import { useState } from "react";
import type { Chat, Project } from "./workspaceApi";
import type { Language } from "./language";

const key = "braincode.sidebar";
type Visibility = "show" | "hide";
type Preferences = {
  recent: boolean;
  hideEmpty: boolean;
  exceptions: Record<number, Visibility>;
};

function stored(): Preferences {
  const settings: Preferences = { recent: false, hideEmpty: false, exceptions: {} };
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? "{}");
    settings.recent = value.recent === true;
    settings.hideEmpty = value.hideEmpty === true;
    for (const [id, choice] of Object.entries(value.exceptions ?? {})) {
      if (/^[1-9]\d*$/.test(id) && (choice === "show" || choice === "hide")) settings.exceptions[Number(id)] = choice;
    }
  } catch { /* Fall back to the default project list. */ }
  return settings;
}

export function byActivity(a: Chat, b: Chat) {
  return b.activity - a.activity || b.latest - a.latest || b.id - a.id;
}

export function visibleProject(id: number, populated: Set<number>, settings: Preferences) {
  if (populated.has(id)) return true;
  const choice = settings.exceptions[id];
  return choice ? choice === "show" : !settings.hideEmpty;
}

export function useSidebarSettings() {
  const [settings, set] = useState(stored);
  function change(patch: Partial<Preferences>) {
    const next = { ...settings, ...patch };
    set(next);
    try { localStorage.setItem(key, JSON.stringify(next)); }
    catch { /* Maintain the session preference when storage is unavailable. */ }
  }
  return { settings, change };
}

const copy = {
  en: {
    recent: "Sort conversations by recent activity", hide: "Hide empty projects", empty: "Empty projects",
    help: "Projects with active conversations always appear. The Projects page shows all unarchived projects.",
    auto: "Default", show: "Show", hideOne: "Hide",
  },
  tr: {
    recent: "Sohbetleri son etkinliğe göre sırala", hide: "Boş projeleri gizle", empty: "Boş projeler",
    help: "Aktif sohbeti olan projeler her zaman görünür. Projeler sayfasında arşivlenmemiş tüm projeleri bulabilirsin.",
    auto: "Varsayılan", show: "Göster", hideOne: "Gizle",
  },
};

export function SidebarSettings({ settings, change, language, empty }: ReturnType<typeof useSidebarSettings> & {
  language: Language; empty: Project[];
}) {
  const t = copy[language];
  return <div className="appearance-form sidebar-settings">
    <label>{t.recent}
      <input name="recent" type="checkbox" checked={settings.recent} onChange={e => change({ recent: e.target.checked })} />
    </label>
    <label>{t.hide}
      <input name="hideEmpty" type="checkbox" checked={settings.hideEmpty} onChange={e => change({ hideEmpty: e.target.checked })} />
    </label>
    <small>{t.help}</small>
    {!!empty.length && <section>
      <h3>{t.empty}</h3>
      {empty.map(project => <label key={project.id} title={project.folder}>
        <span className="truncate">{project.name}</span>
        <select value={settings.exceptions[project.id] ?? ""} onChange={event => {
          const exceptions = { ...settings.exceptions };
          const value = event.target.value;
          if (value === "show" || value === "hide") exceptions[project.id] = value;
          else delete exceptions[project.id];
          change({ exceptions });
        }}>
          <option value="">{t.auto}</option>
          <option value="show">{t.show}</option>
          <option value="hide">{t.hideOne}</option>
        </select>
      </label>)}
    </section>}
  </div>;
}
