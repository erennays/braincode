import { useEffect, useState } from "react";
import { ago } from "./ago";
import { knownModels, providerNames } from "./agents";
import type { Language } from "./language";
import { post, type Provider } from "./workspaceApi";
import "./usage.css";

type Tokens = { input: number; cached: number; output: number };
type Limit = {
  provider: Provider; key: string; name: string | null; minutes: number | null;
  used: number | null; resets: number | null; status: string | null; updated: number;
};
type Report = { limits: Limit[]; models: (Tokens & { provider: Provider; model: string | null; turns: number })[]; chat: Tokens };

const copy = {
  en: {
    limits: "Subscription limits", used: "used", resets: "Resets", seen: "Reported", ago: "ago",
    noLimits: "Nothing reported yet. Codex reports its limits when it connects. Claude reports them while it answers.",
    unknown: "Percentage not reported", near: "Close to the limit", reached: "Limit reached",
    tokens: "Tokens used in BrainCode", noTokens: "No recorded messages in this period.",
    days: { 1: "24 hours", 7: "7 days", 30: "30 days" }, model: "Model", turns: "Replies", input: "Input", cached: "Cached", output: "Output",
    note: "Input includes cached tokens. Antigravity, Copilot and other ACP agents do not report token use.",
    chat: "This conversation", hour: "hours", day: "days", window: "Window", failed: "Could not read the usage records.", loading: "Loading…",
  },
  tr: {
    limits: "Abonelik sınırları", used: "kullanıldı", resets: "Yenilenme", seen: "Bildirim", ago: "önce",
    noLimits: "Henüz bilgi gelmedi. Codex sınırlarını bağlanınca, Claude ise yanıt verirken bildirir.",
    unknown: "Yüzde bildirilmedi", near: "Sınıra yaklaştın", reached: "Sınıra ulaşıldı",
    tokens: "BrainCode içinde kullanılan token", noTokens: "Bu dönemde kayıtlı mesaj yok.",
    days: { 1: "24 saat", 7: "7 gün", 30: "30 gün" }, model: "Model", turns: "Yanıt", input: "Girdi", cached: "Önbellek", output: "Çıktı",
    note: "Girdi, önbellekten okunanları da içerir. Antigravity, Copilot ve diğer ACP ajanları token kullanımını bildirmiyor.",
    chat: "Bu sohbet", hour: "saatlik", day: "günlük", window: "Dönem", failed: "Kullanım kayıtları okunamadı.", loading: "Yükleniyor…",
  },
};
const periods = [1, 7, 30] as const;

export function Usage({ language, chat }: { language: Language; chat?: number }) {
  const t = copy[language];
  const [days, setDays] = useState<typeof periods[number]>(7);
  const [report, setReport] = useState<Report | null>();
  useEffect(() => {
    const controller = new AbortController();
    post<Report>("usage", { days, chat }, controller.signal).then(setReport)
      .catch(() => { if (!controller.signal.aborted) setReport(null); });
    return () => controller.abort();
  }, [days, chat]);
  if (!report) return <p role={report === null ? "alert" : "status"}>{report === null ? t.failed : t.loading}</p>;

  const now = Date.now() / 1000;
  const short = new Intl.NumberFormat(language, { notation: "compact", maximumFractionDigits: 1 });
  const when = new Intl.DateTimeFormat(language, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const span = ({ minutes, name, key }: Limit) => {
    const length = !minutes ? t.window : minutes < 1440 ? Math.round(minutes / 60) + " " + t.hour : Math.round(minutes / 1440) + " " + t.day;
    const scope = name ?? key.match(/^seven_day_(\w+)$/)?.[1];
    return scope ? length + " · " + scope : length;
  };
  return <div className="usage">
    <h3>{t.limits}</h3>
    {!report.limits.length && <p>{t.noLimits}</p>}
    {report.limits.map(item => {
      const state = item.status === "rejected" || (item.used ?? 0) >= 100 ? "reached"
        : item.status === "allowed_warning" || (item.used ?? 0) >= 80 ? "near" : undefined;
      const percent = item.used === null ? undefined : Math.min(100, Math.max(0, Math.round(item.used)));
      return <div className="usage-limit" key={item.provider + item.key} data-state={state}>
        <div><b>{providerNames[item.provider]}</b><span className="truncate">{span(item)}</span>
          <span>{percent === undefined ? t.unknown : language === "tr" ? `%${percent} ${t.used}` : `${percent}% ${t.used}`}</span></div>
        {percent !== undefined && <progress max={100} value={percent} aria-label={providerNames[item.provider] + " " + span(item)} />}
        <small>{state && <strong>{t[state]} · </strong>}{item.resets && t.resets + ": " + when.format(item.resets * 1000) + " · "}
          {t.seen}: {now - item.updated < 60 ? ago(item.updated, now, language) : ago(item.updated, now, language) + " " + t.ago}</small>
      </div>;
    })}
    <h3>{t.tokens}</h3>
    <div className="usage-days">{periods.map(value => <button key={value} aria-pressed={days === value}
      onClick={() => setDays(value)}>{t.days[value]}</button>)}</div>
    {!report.models.length ? <p>{t.noTokens}</p> : <div className="usage-table"><table>
      <thead><tr><th>{t.model}</th><th>{t.turns}</th><th>{t.input}</th><th>{t.cached}</th><th>{t.output}</th></tr></thead>
      <tbody>{report.models.map(item => <tr key={item.provider + "/" + item.model}>
        <th scope="row"><small>{providerNames[item.provider]}</small>
          {knownModels(item.provider)?.find(m => m.id === item.model)?.name ?? item.model ?? "—"}</th>
        <td>{item.turns}</td>
        {[item.input, item.cached, item.output].map((n, i) => <td key={i} title={n.toLocaleString(language)}>{short.format(n)}</td>)}
      </tr>)}</tbody>
    </table></div>}
    {chat !== undefined && report.chat.input + report.chat.output > 0 && <p>{t.chat}: {t.input} {short.format(report.chat.input)} · {t.output} {short.format(report.chat.output)}</p>}
    <small>{t.note}</small>
  </div>;
}
