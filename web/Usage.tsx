import { useEffect, useState } from "react";
import { pace, countdown } from "./pace";
import { ago } from "./ago";
import { knownModels, providerNames } from "./agents";
import type { Language } from "./language";
import { post, type Provider } from "./workspaceApi";
import type { Limit } from "./quota";
import "./usage.css";

type Tokens = { input: number; cached: number; output: number; reasoning: number | null; processed: number | null; partial: boolean };
type Day = Pick<Tokens, "input" | "cached" | "output"> & { date: string; turns: number; priced: number; cost_usd: number | null };
type Report = {
  daily: Day[];
  limits: Limit[];
  models: (Tokens & { profile?: string; name?: string; provider: Provider; model: string | null; turns: number })[];
  chat: Tokens & { turns: number; reported: number; priced: number; cost_usd: number | null };
};

const copy = {
  en: {
    waiting: "Reset passed. Waiting for a new report.", ahead: "Ahead of pace", onPace: "On pace", estimate: "May run out around",
    left: "Time left", launcher: "Launcher", recorded: "Last reported use", missing: "Records without a price",
    unpriced: "No cost reported for this period.", daily: "Daily tokens", fresh: "Uncached input", costs: "Cost", tab: "Tokens",
    group: "Launchers can share an account. Do not add percentages.",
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
    waiting: "Dönem bitti. Yeni rapor bekleniyor.", ahead: "Hızlı tüketiyorsun", onPace: "Normal hızda", estimate: "Tahmini tükenme",
    left: "Kalan süre", launcher: "Başlatıcı", recorded: "Son bildirilen kullanım", missing: "Fiyatı bildirilmeyen kayıt",
    unpriced: "Bu dönem için maliyet bildirilmedi.", daily: "Günlük token", fresh: "Önbelleksiz girdi", costs: "Maliyet", tab: "Token",
    group: "Başlatıcılar aynı hesabı kullanabilir. Yüzdeleri toplama.",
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
  const [now, tick] = useState(() => Date.now() / 1000);
  const [cost, showCost] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const update = () => tick(Date.now() / 1000);
    const watch = () => {
      clearInterval(timer);
      if (document.hidden) return;
      update();
      timer = setInterval(() => { update(); reload(n => n + 1); }, 60000);
    };
    const back = () => { watch(); if (!document.hidden) reload(n => n + 1); };
    watch();
    document.addEventListener("visibilitychange", back);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", back); };
  }, []);
  if (!report) return <p role={report === null ? "alert" : "status"}>{report === null ? t.failed : t.loading}</p>;

  const groups = new Map<string, Limit[]>();
  for (const item of report.limits) {
    const key = item.quota ?? item.provider;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  const missing = report.daily.reduce((sum, d) => sum + d.turns - d.priced, 0);
  const prices = report.daily.flatMap(d => d.cost_usd === null ? [] : [d.cost_usd]);
  const short = new Intl.NumberFormat(language, { notation: "compact", maximumFractionDigits: 1 });
  const when = new Intl.DateTimeFormat(language, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const { chat: total } = report;
  const percentFormat = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 1 });
  const whole = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 0 });
  const span = ({ minutes, name, scope }: Limit) => {
    const length = !minutes ? t.window : language === "en" && minutes === 60 ? "1 hour"
      : language === "en" && minutes === 1440 ? "1 day" : minutes % 60 ? countdown(minutes * 60, language)
      : minutes % 1440 ? minutes / 60 + " " + t.hour : minutes / 1440 + " " + t.day;
    return name || scope ? length + " · " + (name ?? scope) : length;
  };
  return <div className="usage">
    <div className="row"><h3>{t.limits}</h3><button type="button" onClick={() => reload(n => n + 1)}>{t.refresh}</button></div>
    <p>{groups.size ? t.group : t.noLimits}</p>
    {[...groups].map(([source, limits], index) => <section className="usage-group" key={source}>
      <h3>{providerNames[limits[0].provider]}{source.includes(":") && " · " + t.launcher + " " + (index + 1)}</h3>
      {limits.map(item => {
        const { state, used, elapsed, estimate } = pace(item, now);
        return <div className="usage-limit" key={item.key} data-state={state}>
          <div><b>{span(item)}</b>{used !== undefined && <span><strong>{percentFormat.format(1 - used / 100)}</strong> {t.remaining}</span>}</div>
          {state === "waiting" ? <p>{t.waiting}</p> : <>
            {used !== undefined && <div className="pace-bar">
              <progress max={100} value={100 - used} aria-label={t.remaining} />
              {elapsed !== undefined && <i style={{ left: 100 - elapsed + "%" }} title={t.left + " · " + whole.format(1 - elapsed / 100)} />}
            </div>}
            <div>{state === "reported" ? t.recorded : t[state]}
              {estimate && " · " + t.estimate + " " + when.format(estimate * 1000)}
            </div>
            {item.resets !== null && <small>{t.resets} · {countdown(item.resets - now, language)} · {when.format(item.resets * 1000)}</small>}
            <small>{elapsed !== undefined && used !== undefined && t.left + " " + whole.format(1 - elapsed / 100) + " · "}
              {t.seen} · {ago(item.updated, now, language)}{now - item.updated >= 60 && " " + t.ago}</small>
          </>}
        </div>;
      })}
    </section>)}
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
    <div className="usage-days usage-tabs">
      <button aria-pressed={!cost} onClick={() => showCost(false)}>{t.tab}</button>
      <button aria-pressed={cost} onClick={() => showCost(true)}>{t.costs}</button>
    </div>
    <div className="usage-days">{periods.map(value => <button key={value} aria-pressed={days === value}
      onClick={() => setDays(value)}>{t.days[value]}</button>)}</div>
    {cost ? <div className="cost-summary">
      <h3>{t.cost}</h3>
      <p><strong>{prices.length ? new Intl.NumberFormat(language, { style: "currency", currency: "USD", currencyDisplay: "code", maximumFractionDigits: 6 })
        .format(prices.reduce((a,b) => a + b, 0)) : t.unpriced}</strong></p>
      {missing > 0 && <p>{t.missing} · {missing}</p>}
    </div> : <>
    {!!report.daily.length && <Daily key={days} records={report.daily} language={language} />}
    <h3>{t.tokens}</h3>
    {!report.models.length ? <p>{t.noTokens}</p> : <div className="usage-table"><table>
      <thead><tr><th>{t.model}</th><th>{t.turns}</th><th>{t.input}</th><th>{t.cached}</th><th>{t.output}</th></tr></thead>
      <tbody>{report.models.map(item => <tr key={(item.profile ?? item.provider) + "/" + item.model}>
        <th scope="row"><small>{item.name ?? providerNames[item.provider]}</small>
          {knownModels(item.profile ?? item.provider)?.find(m => m.id === item.model)?.name ?? item.model ?? "—"}</th>
        <td>{item.turns}{item.partial && <small> · {t.partial}</small>}</td>
        {[item.input, item.cached, item.output].map((n, i) => <td key={i} title={n.toLocaleString(language)}>{short.format(n)}</td>)}
      </tr>)}</tbody>
    </table></div>}
    </>}
    <small>{t.note}</small>
  </div>;
}

function Daily({ records, language }: { records: Day[]; language: Language }) {
  const t = copy[language];
  const [selected, select] = useState<string>();
  const offset = (d: Day) => (Date.parse(d.date) - Date.parse(records[0].date)) / 86400000;
  const peak = Math.max(1, ...records.map(d => d.input + d.output));
  const labels = [t.fresh, t.cached, t.output];
  const values = (d: Day) => [Math.max(0, d.input - d.cached), d.cached, d.output];
  const current = records.find(d => d.date === selected) ?? records[records.length - 1];
  const date = (d: Day) => new Date(d.date + "T12:00:00").toLocaleDateString(language, { month: "short", day: "numeric" });
  return <section className="daily">
    <h3>{t.daily} · {date(current)}</h3>
    <div className="daily-bars" style={{ gridTemplateColumns: `repeat(${offset(records[records.length - 1]) + 1}, minmax(0, 1fr))` }} role="group" aria-label={t.daily}>
      {records.map(d => <button key={d.date} style={{ gridColumn: offset(d) + 1 }} aria-pressed={current === d}
        aria-label={[date(d), ...values(d).map((n,i) => labels[i] + " " + n.toLocaleString(language))].join(", ")}
        onFocus={() => select(d.date)} onClick={() => select(d.date)} onPointerEnter={() => select(d.date)}>
        {values(d).map((n,i) => <i key={i} style={{ height: n / peak * 100 + "%" }} />)}
      </button>)}
    </div>
    <div className="daily-range"><small>{date(records[0])}</small>{records.length > 1 && <small>{date(records[records.length - 1])}</small>}</div>
    <div className="daily-values">{values(current).map((n,i) => <span key={i}><i />{labels[i]} {n.toLocaleString(language)}</span>)}</div>
  </section>;
}
