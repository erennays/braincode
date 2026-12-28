import { useEffect, useState } from "react";
import { ago } from "./ago";
import { knownModels, providerNames } from "./agents";
import type { Language } from "./language";
import { post, type Provider } from "./workspaceApi";
import type { Limit } from "./quota";
import "./usage.css";

type Tokens = { input: number; cached: number; output: number; reasoning: number | null; processed: number | null; partial: boolean };
type Report = {
  limits: Limit[];
  models: (Tokens & { profile?: string; name?: string; provider: Provider; model: string | null; turns: number })[];
  chat: Tokens & { turns: number; reported: number; priced: number; cost_usd: number | null };
};

const copy = {
  en: {
    refresh: "Refresh records", remaining: "remaining", total: "Total", reasoning: "Reasoning", partial: "Incomplete data",
    reported: "Replies with data", cost: "Reported cost", allTime: "All time",
    limits: "Subscription limits", resets: "Resets", seen: "Reported", ago: "ago",
    noLimits: "Nothing reported yet. Codex reports its limits when it connects. Claude reports them while it answers.",
    unknown: "Percentage not reported", near: "Close to the limit", reached: "Limit reached",
    tokens: "Tokens used in BrainCode", noTokens: "No recorded messages in this period.",
    days: { 1: "24 hours", 7: "7 days", 30: "30 days" }, model: "Model", turns: "Replies", input: "Input", cached: "Cached", output: "Output",
    note: "Cached tokens are part of input. Reasoning is part of output. ACP usage is unavailable. Reported costs may differ from billing.",
    chat: "This conversation", hour: "hours", day: "days", window: "Window", failed: "Could not read the usage records.", loading: "Loading…",
  },
  tr: {
    refresh: "Kayıtları yenile", remaining: "kaldı", total: "Toplam", reasoning: "Akıl yürütme", partial: "Eksik veri",
    reported: "Veri bildiren yanıtlar", cost: "Bildirilen maliyet", allTime: "Tüm zamanlar",
    limits: "Abonelik sınırları", resets: "Yenilenme", seen: "Bildirim", ago: "önce",
    noLimits: "Henüz bilgi gelmedi. Codex sınırlarını bağlanınca, Claude ise yanıt verirken bildirir.",
    unknown: "Yüzde bildirilmedi", near: "Sınıra yaklaştın", reached: "Sınıra ulaşıldı",
    tokens: "BrainCode içinde kullanılan token", noTokens: "Bu dönemde kayıtlı mesaj yok.",
    days: { 1: "24 saat", 7: "7 gün", 30: "30 gün" }, model: "Model", turns: "Yanıt", input: "Girdi", cached: "Önbellek", output: "Çıktı",
    note: "Önbellek girdiye, akıl yürütme çıktıya dahildir. ACP kullanım verisi yok. Bildirilen maliyet faturadan farklı olabilir.",
    chat: "Bu sohbet", hour: "saatlik", day: "günlük", window: "Dönem", failed: "Kullanım kayıtları okunamadı.", loading: "Yükleniyor…",
  },
};
const periods = [1, 7, 30] as const;

export function Usage({ language, chat }: { language: Language; chat?: number }) {
  const t = copy[language];
  const [days, setDays] = useState<typeof periods[number]>(7);
  const [revision, reload] = useState(0);
  const [report, setReport] = useState<Report | null>();
  useEffect(() => {
    const controller = new AbortController();
    post<Report>("usage", { days, chat }, controller.signal).then(setReport)
      .catch(() => { if (!controller.signal.aborted) setReport(null); });
    return () => controller.abort();
  }, [days, chat, revision]);
  useEffect(() => {
    if (!report) return;
    const reset = Math.min(...report.limits.map(w => w.resets ?? Infinity));
    const timer = setTimeout(() => reload(n => n + 1), Math.min(60000, Math.max(1000, reset * 1000 - Date.now() + 100)));
    return () => clearTimeout(timer);
  }, [report]);
  if (!report) return <p role={report === null ? "alert" : "status"}>{report === null ? t.failed : t.loading}</p>;

  const now = Date.now() / 1000;
  const short = new Intl.NumberFormat(language, { notation: "compact", maximumFractionDigits: 1 });
  const when = new Intl.DateTimeFormat(language, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const { chat: total } = report;
  const percentFormat = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1 });
  const span = ({ minutes, name, scope }: Limit) => {
    const length = !minutes ? t.window : minutes < 1440 ? Math.round(minutes / 60) + " " + t.hour : Math.round(minutes / 1440) + " " + t.day;
    return name || scope ? length + " · " + (name ?? scope) : length;
  };
  return <div className="usage">
    <div className="row"><h3>{t.limits}</h3><button type="button" onClick={() => reload(n => n + 1)}>{t.refresh}</button></div>
    {!!report.limits.length && <p>{language === "tr" ? "Aynı başlatıcının kotası ortak gösterilir. Farklı başlatıcılar da aynı hesabı kullanabilir. Yüzdeleri toplama." : "Profiles sharing a launcher share these reports. Other launchers may use the same login. Do not add percentages."}</p>}
    {!report.limits.length && <p>{t.noLimits}</p>}
    {report.limits.map(item => {
      const state = item.status === "rejected" || (item.used ?? 0) >= 100 ? "reached"
        : item.status === "allowed_warning" || (item.used ?? 0) >= 80 ? "near" : undefined;
      const remaining = item.status === "rejected" ? 0 : item.used === null ? undefined : Math.max(0, Math.min(100, 100 - item.used));
      return <div className="usage-limit" key={(item.quota ?? item.provider) + item.key} data-state={state}>
        <div><b>{providerNames[item.provider]}{item.quota?.includes(":") && (language === "tr" ? " · Özel CLI" : " · Custom CLI")}</b><span className="truncate">{span(item)}</span>
          <span>{remaining === undefined ? t.unknown : percentFormat.format(remaining / 100) + " " + t.remaining}</span></div>
        {remaining !== undefined && <progress max={100} value={remaining} aria-label={providerNames[item.provider] + " " + span(item)} />}
        <small>{state && <strong>{t[state]} · </strong>}{item.resets && t.resets + ": " + when.format(item.resets * 1000) + " · "}
          {t.seen}: {now - item.updated < 60 ? ago(item.updated, now, language) : ago(item.updated, now, language) + " " + t.ago}</small>
      </div>;
    })}
    {chat !== undefined && total.turns > 0 && <section className="usage-chat">
      <h3>{t.chat} · {t.allTime}</h3>
      <p>{t.reported} · {total.reported}/{total.turns} {total.partial && <strong>· {t.partial}</strong>}</p>
      {total.processed !== null && <dl>
        {[[t.total, total.processed], [t.input, total.input], [t.cached, total.cached],
          [t.output, total.output], [t.reasoning, total.reasoning]].map(([label, count]) =>
          typeof count === "number" && <div key={label}><dt>{label}</dt><dd>{count.toLocaleString(language)}</dd></div>)}
      </dl>}
      {total.cost_usd !== null && <p>{t.cost} ({total.priced}/{total.turns}) · {new Intl.NumberFormat(language,
        {style: "currency", currency: "USD", currencyDisplay: "code", maximumFractionDigits: 6}).format(total.cost_usd)}</p>}
    </section>}
    <h3>{t.tokens}</h3>
    <div className="usage-days">{periods.map(value => <button key={value} aria-pressed={days === value}
      onClick={() => setDays(value)}>{t.days[value]}</button>)}</div>
    {!report.models.length ? <p>{t.noTokens}</p> : <div className="usage-table"><table>
      <thead><tr><th>{t.model}</th><th>{t.turns}</th><th>{t.input}</th><th>{t.cached}</th><th>{t.output}</th></tr></thead>
      <tbody>{report.models.map(item => <tr key={(item.profile ?? item.provider) + "/" + item.model}>
        <th scope="row"><small>{item.name ?? providerNames[item.provider]}</small>
          {knownModels(item.profile ?? item.provider)?.find(m => m.id === item.model)?.name ?? item.model ?? "—"}</th>
        <td>{item.turns}{item.partial && <small> · {t.partial}</small>}</td>
        {[item.input, item.cached, item.output].map((n, i) => <td key={i} title={n.toLocaleString(language)}>{short.format(n)}</td>)}
      </tr>)}</tbody>
    </table></div>}
    <small>{t.note}</small>
  </div>;
}
