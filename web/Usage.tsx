import { type ReactNode, useEffect, useId, useState } from "react";
import { Modal } from "./Dialogs";
import { Icon } from "./Icon";
import { ProviderLogo } from "./Logo";
import { workspaceCopy } from "./workspaceCopy";
import { pace, countdown } from "./pace";
import { ago } from "./ago";
import { knownModels, providerNames } from "./agents";
import type { Language } from "./language";
import { post, type Provider } from "./workspaceApi";
import type { Limit } from "./quota";
import "./usage.css";

type Tokens = { input: number; cached: number; output: number; reasoning: number | null; processed: number | null; partial: boolean };
type Day = Pick<Tokens, "input" | "cached" | "output"> & { provider: Provider; processed: number; partial: boolean; date: string; turns: number; priced: number; cost_usd: number | null };
type Report = {
  today: string;
  daily: Day[];
  limits: Limit[];
  models: (Tokens & { profile?: string; name?: string; provider: Provider; model: string | null; cost_usd: number | null; turns: number })[];
  chat: Tokens & { turns: number; reported: number; priced: number; cost_usd: number | null };
};

const copy = {
  en: {
    waiting: "Reset passed. Waiting for a new report.", ahead: "Ahead of pace", onPace: "On pace", estimate: "May run out around",
    left: "Time left", launcher: "Launcher", recorded: "Last reported use", missing: "Records without a price",
    unpriced: "No cost reported for this period.", daily: "Daily processed tokens", fresh: "Uncached input", costs: "Cost", tokens: "Tokens",
    group: "Launchers can share an account. Do not add percentages.",
    refresh: "Refresh records", remaining: "left", total: "Total", reasoning: "Reasoning", partial: "Incomplete data",
    reported: "Replies with data", cost: "Reported cost", allTime: "All time",
    limits: "Limits", resets: "Resets", seen: "Reported", ago: "ago",
    noLimits: "Nothing reported yet. Codex reports its limits when it connects. Claude reports them while it answers.",
    unknown: "Percentage not reported", near: "Close to the limit", reached: "Limit reached",
    all: "All providers", session: "Session", weekly: "Weekly", byType: "Tokens by type",
    breakdown: "Breakdown", date: "Day", share: "Share", dailyCost: "Daily reported cost", processed: "Processed tokens", noTokens: "No recorded messages in this period.",
    days: { 1: "24 hours", 7: "7 days", 30: "30 days", 90: "90 days" }, model: "Model", turns: "Replies", input: "Input", cached: "Cached", output: "Output",
    note: "Cached tokens are part of input. Reasoning is part of output. ACP usage is unavailable. Reported costs may differ from billing.",
    chat: "This conversation", hour: "hours", day: "days", window: "Window", failed: "Could not read the usage records.", loading: "Loading…",
  },
  tr: {
    waiting: "Dönem bitti. Yeni rapor bekleniyor.", ahead: "Hızlı tüketiyorsun", onPace: "Normal hızda", estimate: "Tahmini tükenme",
    left: "Kalan süre", launcher: "Başlatıcı", recorded: "Son bildirilen kullanım", missing: "Fiyatı bildirilmeyen kayıt",
    unpriced: "Bu dönem için maliyet bildirilmedi.", daily: "Günlük token", fresh: "Cache dışı Input", costs: "Maliyet", tokens: "Token",
    group: "Başlatıcılar aynı hesabı kullanabilir. Yüzdeleri toplama.",
    refresh: "Kayıtları yenile", remaining: "kaldı", total: "Toplam", reasoning: "Reasoning", partial: "Eksik veri",
    reported: "Veri bildiren yanıtlar", cost: "Bildirilen maliyet", allTime: "Tüm zamanlar",
    limits: "Kotalar", resets: "Yenilenme", seen: "Bildirim", ago: "önce",
    noLimits: "Henüz bilgi gelmedi. Codex sınırlarını bağlanınca, Claude ise yanıt verirken bildirir.",
    unknown: "Yüzde bildirilmedi", near: "Sınıra yaklaştın", reached: "Sınıra ulaşıldı",
    all: "Tüm sağlayıcılar", session: "Oturum", weekly: "Haftalık", byType: "Türe göre token",
    breakdown: "Ayrıntılar", date: "Gün", share: "Pay", dailyCost: "Günlük bildirilen maliyet", processed: "İşlenen token", noTokens: "Bu dönemde kayıtlı mesaj yok.",
    days: { 1: "24 saat", 7: "7 gün", 30: "30 gün", 90: "90 gün" }, model: "Model", turns: "Yanıt", input: "Input", cached: "Cache", output: "Output",
    note: "Cache Input’a, Reasoning Output’a dahildir. ACP kullanım verisi yok. Bildirilen maliyet faturadan farklı olabilir.",
    chat: "Bu sohbet", hour: "saatlik", day: "günlük", window: "Dönem", failed: "Kullanım kayıtları okunamadı.", loading: "Yükleniyor…",
  },
};
const periods = [1, 7, 30, 90] as const;

type Tab = "costs" | "tokens" | "limits";

export function Usage({ language, chat, close, locked, alert }: {
  language: Language; chat?: number; close: () => void; locked: boolean; alert: ReactNode;
}) {
  const t = copy[language];
  const [days, setDays] = useState<typeof periods[number]>(30);
  const [revision, reload] = useState(0);
  const [report, setReport] = useState<Report | null>();
  useEffect(() => {
    const controller = new AbortController();
    post<Report>("usage", { days, chat }, controller.signal).then(setReport)
      .catch(() => { if (!controller.signal.aborted) setReport(null); });
    return () => controller.abort();
  }, [days, chat, revision]);
  const [now, tick] = useState(() => Date.now() / 1000);
  const [tab, show] = useState<Tab>("limits");
  const [provider, filter] = useState<Provider | "">("");
  const text = workspaceCopy[language];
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
  const providers = new Set(report ? [...report.limits, ...report.daily].map(item => item.provider) : []);
  if (provider) providers.add(provider);
  const matches = (item: { provider: Provider }) => !provider || item.provider === provider;
  const tools = <>
    <span aria-hidden="true">/</span>
    <select aria-label={t.all} value={provider} onChange={e => filter(e.target.value as Provider | "")} disabled={locked}>
      <option value="">{t.all}</option>
      {[...providers].map(p => <option key={p} value={p}>{providerNames[p]}</option>)}
    </select>
    {tab !== "limits" && <div className="usage-switch periods">{periods.map(n =>
      <button key={n} disabled={locked} aria-pressed={days === n} onClick={() => { if (days !== n) { setReport(undefined); setDays(n); } }}>{t.days[n]}</button>)}</div>}
    <div className="usage-switch tabs">{(["costs", "tokens", "limits"] as const).map(key =>
      <button key={key} disabled={locked} aria-pressed={tab === key} onClick={() => show(key)}>{t[key]}</button>)}</div>
    <button className="square" disabled={locked} title={t.refresh} aria-label={t.refresh} onClick={() => { tick(Date.now()/1000); reload(n => n + 1); }}><Icon name="refresh" /></button>
  </>;
  return <Modal className="usage-dialog" tools={tools} title={text.usage} text={text} close={close} locked={locked}>
    <div className="usage-scroll" key={tab + provider + days}>
      {alert}
      <fieldset className="usage" disabled={locked}>
        {!report ? <p role={report === null ? "alert" : "status"}>{report === null ? t.failed : t.loading}</p>
          : tab === "limits" ? <Limits items={report.limits.filter(matches)} language={language} now={now} />
          : <Analytics language={language} cost={tab === "costs"} days={days} today={report.today}
              daily={report.daily.filter(matches)} models={report.models.filter(matches)}
              chat={tab === "tokens" && chat !== undefined && report.chat.turns ? report.chat : undefined} />}
      </fieldset>
    </div>
  </Modal>;
}

function Limits({ items, language, now }: { items: Limit[]; language: Language; now: number }) {
  const t = copy[language];
  const groups = new Map<string, Limit[]>();
  for (const item of items) {
    const key = item.quota ?? item.provider;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(item);
  }
  if (!groups.size) return <p className="usage-empty">{t.noLimits}</p>;
  const launchers = groups.size > new Set(items.map(x => x.provider)).size;
  const ordered = [...groups].sort(([,a], [,b]) => b[0].provider.localeCompare(a[0].provider));
  const first = (provider: Provider) => ordered.findIndex(([, rows]) => rows[0].provider === provider);
  return <>
    {ordered.map(([source, limits], index) =>
      <section className="usage-group" key={source}>
        <h3><ProviderLogo provider={limits[0].provider} />{providerNames[limits[0].provider]}
          {source.includes(":") && " · " + t.launcher + " " + (index - first(limits[0].provider) + 1)}</h3>
        {limits.map(item => <LimitCard key={item.key} item={item} language={language} now={now} />)}
      </section>)}
    {launchers && <small>{t.group}</small>}
  </>;
}

function LimitCard({ item, language, now }: { item: Limit; language: Language; now: number }) {
  const t = copy[language];
  const id = useId();
  const { state, used, elapsed, estimate } = pace(item, now);
  const { minutes, name, scope, resets } = item;
  const when = new Intl.DateTimeFormat(language, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const percent = (value: number) => (value / 100).toLocaleString(language, { style: "percent", maximumFractionDigits: 1 });
  const duration = minutes === 300 ? t.session : minutes === 10080 ? t.weekly : !minutes ? t.window
    : language === "en" && minutes === 60 ? "1 hour" : language === "en" && minutes === 1440 ? "1 day"
    : minutes % 60 ? countdown(minutes * 60, language) : minutes % 1440 ? minutes / 60 + " " + t.hour : minutes / 1440 + " " + t.day;
  const title = [duration, name || scope].filter(Boolean).join(" · ");
  const status = state === "reported" ? t.recorded : t[state];
  return <div className="usage-limit" tabIndex={0} role="group" aria-label={title} aria-describedby={id} data-provider={item.provider}>
    <div>{title}
      {used !== undefined && <div className="remaining"><strong>{percent(100 - used)}</strong> {t.remaining}
        <span aria-label={status} role="img">{state === "onPace" ? "↘" : state === "reported" ? "→" : "↗"}</span></div>}
    </div>
    {used === undefined ? <p>{status}{state === "near" && " · " + t.unknown}
      {state !== "waiting" && resets !== null && " · ↻ " + countdown(resets - now, language)}</p> :
      <div className="pace-bar">
        <div style={{ width: 100 - used + "%" }} />
        {elapsed !== undefined && <i style={{ left: 100 - elapsed + "%" }} />}
        {resets !== null && <small>↻ {countdown(resets - now, language)}</small>}
      </div>}
    <div className="usage-tip" role="tooltip" id={id}>
      {status}
      {estimate && <div>{t.estimate} · {when.format(estimate * 1000)}</div>}
      {elapsed !== undefined && <div>{t.left} · {percent(100 - elapsed)}</div>}
      {resets !== null && <div>{t.resets} · {when.format(resets * 1000)}</div>}
      <div>{t.seen} · {ago(item.updated, now, language)}{now - item.updated >= 60 && " " + t.ago}</div>
    </div>
  </div>;
}

type Amount = { processed: number | null; cost_usd: number | null };
function sum(records: Day[]) {
  const add = (key: "processed" | "input" | "cached" | "output" | "turns" | "priced" | "cost_usd") =>
    records.reduce((n, item) => n + (item[key] ?? 0), 0);
  return { processed: add("processed"), input: add("input"), cached: add("cached"), output: add("output"),
    turns: add("turns"), priced: add("priced"), cost_usd: add("priced") ? add("cost_usd") : null,
    partial: records.some(item => item.partial) };
}

function formats(language: Language) {
  const compact = new Intl.NumberFormat(language, { notation: "compact", maximumFractionDigits: 1 });
  const usd = new Intl.NumberFormat(language, { style: "currency", currency: "USD" });
  const precise = new Intl.NumberFormat(language, { style: "currency", currency: "USD", maximumFractionDigits: 6 });
  const day = new Intl.DateTimeFormat(language, { day: "numeric", month: "short", timeZone: "UTC" });
  return {
    tokens: (n: number | null) => n === null ? "—" : compact.format(n),
    money: (n: number | null) => n === null ? "—" : n < .01 ? precise.format(n) : usd.format(n),
    date: (key: string) => day.format(Date.parse(key)),
  };
}

function Analytics({ language, cost, days, today, daily, models, chat }: Pick<Report, "daily" | "models" | "today"> & {
  language: Language; cost: boolean; days: number; chat?: Report["chat"];
}) {
  const t = copy[language];
  const [byDay, group] = useState(false);
  const { tokens, money, date } = formats(language);
  const total = sum(daily);
  const value = (row: Amount) => cost ? row.cost_usd : row.processed;
  const format = cost ? money : tokens;
  const amount = value(total);
  const share = (row: Amount) => {
    const n = value(row);
    return amount && n !== null ? n / amount : null;
  };
  const percentage = (row: Amount) => share(row)?.toLocaleString(language, { style: "percent", maximumFractionDigits: 1 }) ?? "—";
  const rank = (a: Amount, b: Amount) => (value(b) ?? -1) - (value(a) ?? -1);
  const providers = [...new Set(daily.map(item => item.provider))].map(provider =>
    ({ provider, ...sum(daily.filter(item => item.provider === provider)) })).sort(rank);
  const types = [[t.fresh, Math.max(0, total.input - total.cached)], [t.cached, total.cached], [t.output, total.output]] as const;
  const rows = byDay ? [...new Set(daily.map(item => item.date))].reverse().map(key =>
    ({ key, label: date(key), provider: providers.length === 1 ? providers[0].provider : undefined, ...sum(daily.filter(item => item.date === key)) }))
    : models.map(item => ({ ...item, key: JSON.stringify([item.provider, item.profile, item.model]),
      label: [item.name, knownModels(item.profile ?? item.provider)?.find(m => m.id === item.model)?.name ?? item.model ?? "—"].filter(Boolean).join(" · ") })).sort(rank);
  return <>
    {!daily.length ? <p className="usage-empty">{t.noTokens}</p> : <>
      <section className="usage-overview">
        <div>
          <strong>{format(amount)}</strong>
          <small>{total.turns} {t.turns.toLocaleLowerCase(language)}{total.partial && " · " + t.partial}</small>
          {providers.map(row => <div className="usage-provider" key={row.provider} data-provider={row.provider}>
            <div><i /><ProviderLogo provider={row.provider} />{providerNames[row.provider]}
              <small>{row.turns} {t.turns.toLocaleLowerCase(language)}</small><b>{format(value(row))}</b></div>
            <small>{t.share} {percentage(row)} · {cost ? tokens(row.processed) + " " + t.tokens.toLocaleLowerCase(language) : money(row.cost_usd)}</small>
          </div>)}
          {total.turns > total.priced && <small>{t.missing} · {total.turns - total.priced}</small>}
        </div>
        {amount === null ? <p className="usage-empty">{t.unpriced}</p> :
          <Chart {...{ daily, days, today, language, cost }} providers={providers.map(row => row.provider)} />}
      </section>
      <section><h3>{t.total}</h3>
        <dl>{[[t.processed, tokens(total.processed)], [t.cached, tokens(total.cached)], [t.fresh, tokens(types[0][1])],
          [t.output, tokens(total.output)], [t.cost, money(total.cost_usd)]].map(([key, n]) =>
            <div key={key}><dt>{key}</dt><dd>{n}</dd></div>)}</dl>
      </section>
      <section className="usage-types"><h3>{t.byType}</h3>
        <div className="usage-stack">{types.map(([label, n]) => <i key={label} style={{ flexGrow: n }} />)}</div>
        <div className="usage-legend">{types.map(([label, n]) => <span key={label}>{label} <b>{tokens(n)}</b></span>)}</div>
      </section>
      <section>
        <div className="row"><h3>{t.breakdown}</h3>
          <div className="usage-switch"><button aria-pressed={!byDay} onClick={() => group(false)}>{t.model}</button>
            <button aria-pressed={byDay} onClick={() => group(true)}>{t.date}</button></div>
        </div>
        <table>
          <thead><tr><th>#</th><th>{byDay ? t.date : t.model}</th><th>{t.costs}</th><th>{t.share}</th><th>{t.tokens}</th></tr></thead>
          <tbody>{rows.map((row, i) => <tr key={row.key} data-provider={row.provider}>
            <td>{i + 1}</td><th scope="row"><div>{row.provider && <ProviderLogo provider={row.provider} />}{row.label}
              {row.partial && <small>{t.partial}</small>}</div>
              <i style={{ width: (share(row) ?? 0) * 100 + "%" }} /></th>
            <td>{money(row.cost_usd)}</td><td>{percentage(row)}</td>
            <td title={row.processed?.toLocaleString(language)}>{tokens(row.processed)}</td>
          </tr>)}</tbody>
        </table>
      </section>
    </>}
    {chat && <section className="usage-chat">
      <h3>{t.chat} · {t.allTime}</h3>
      <small>{t.reported} · {chat.reported}/{chat.turns} {chat.partial && " · " + t.partial}</small>
      <dl>
        {chat.processed !== null && ([[t.total, chat.processed], [t.input, chat.input], [t.cached, chat.cached],
          [t.output, chat.output], [t.reasoning, chat.reasoning]] as const).map(([key, n]) =>
          n !== null && <div key={key}><dt>{key}</dt><dd>{n.toLocaleString(language)}</dd></div>)}
        <div><dt>{t.cost} ({chat.priced}/{chat.turns})</dt><dd>{money(chat.cost_usd)}</dd></div>
      </dl>
    </section>}
    <small>{t.note}</small>
  </>;
}

function Chart({ daily, today, days, cost, language, providers }: Pick<Report, "daily" | "today"> & {
  days: number; cost: boolean; language: Language; providers: Provider[];
}) {
  const t = copy[language];
  const [selected, select] = useState<number | null>(null);
  const { date, tokens, money } = formats(language);
  const format = cost ? money : tokens;
  const end = Date.parse(today);
  const count = Math.max(days, 1 + (end - Date.parse(daily[0].date)) / 86400000);
  const dates = Array.from({ length: count }, (_, i) => new Date(end - (count - 1 - i) * 86400000).toISOString().slice(0, 10));
  const series = providers.filter(p => !cost || daily.some(d => d.provider === p && d.priced)).map(provider => {
    const rows = new Map(daily.filter(d => d.provider === provider).map(d => [d.date, d]));
    return { provider, values: dates.map(key => {
      const item = rows.get(key);
      return !item ? 0 : cost ? item.cost_usd : item.processed;
    }) };
  });
  const peak = Math.max(cost ? 0.000001 : 1, ...series.flatMap(line => line.values.map(n => n ?? 0)));
  const unit = 10 ** Math.floor(Math.log10(peak / 4));
  const step = Math.max(cost ? 0.000001 : 1, Math.ceil(peak / 4 / unit) * unit);
  const x = (i: number) => count === 1 ? 300 : 600 * i / (count - 1);
  const y = (n: number) => 216 * (1 - n / (step * 4));
  const label = cost ? t.dailyCost : t.daily;
  const current = Math.min(selected ?? count - 1, count - 1);
  const readout = [date(dates[current]), ...providers.map(provider => {
    const n = series.find(line => line.provider === provider)?.values[current] ?? null;
    return providerNames[provider] + " " + (cost ? money(n) : n?.toLocaleString(language));
  })].join(" · ");
  return <div className="usage-chart">
    <h3>{label}</h3>
    <div className="usage-plot" role="slider" tabIndex={0} aria-label={label} aria-valuemin={1} aria-valuemax={count}
      aria-valuenow={current + 1} aria-valuetext={readout}
      onFocus={() => select(current)} onBlur={() => select(null)}
      onPointerMove={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        select(Math.max(0, Math.min(count - 1, Math.round((e.clientX - rect.left) / rect.width * (count - 1)))));
      }}
      onPointerLeave={e => { if (!e.currentTarget.matches(":focus-visible")) select(null); }}
      onKeyDown={e => {
        if (e.key === "Home") select(0);
        else if (e.key === "End") select(count - 1);
        else if (e.key === "ArrowLeft" || e.key === "ArrowDown") select(Math.max(0, current - 1));
        else if (e.key === "ArrowRight" || e.key === "ArrowUp") select(Math.min(count - 1, current + 1));
        else return;
        e.preventDefault();
      }}>
      {[0,1,2,3,4].map(n => <div className="usage-grid" key={n} style={{ bottom: n * 25 + "%" }}><span>{format(n * step)}</span></div>)}
      <svg viewBox="0 0 600 216" preserveAspectRatio="none" aria-hidden="true">
        {series.map(({ provider, values }) => <g key={provider} data-provider={provider}>
          {values.map((n, i) => {
            if (n === null || (i && values[i-1] !== null)) return null;
            let j = i;
            let path = "M" + x(i) + " " + y(n);
            // Bound each tangent by both adjacent slopes. Control points stay between samples.
            const tangent = (k: number) => {
              const before = values[k-1], after = values[k+1];
              if (before == null || after == null) return 0;
              const a = values[k]! - before, b = after - values[k]!;
              return a * b > 0 ? Math.sign(a) * Math.min(Math.abs(a), Math.abs(b)) : 0;
            };
            while (j + 1 < count && values[j+1] !== null) {
              const a = values[j]! + tangent(j) / 3;
              const b = values[j+1]! - tangent(j+1) / 3;
              path += ` C${x(j+1/3)} ${y(a)} ${x(j+2/3)} ${y(b)} ${x(j+1)} ${y(values[j+1]!)}`;
              j++;
            }
            return j === i ? <circle key={i} cx={x(i)} cy={y(n)} r="3" fill="var(--series)" /> :
              <g key={i}><path d={path + ` V216 H${x(i)} Z`} fill="var(--series)" opacity=".11" />
                <path d={path} stroke="var(--series)" strokeWidth="2" vectorEffect="non-scaling-stroke" fill="none" /></g>;
          })}
        </g>)}
      </svg>
      {selected !== null && <><i style={{ left: x(current)/6 + "%" }} /><output>{readout}</output></>}
    </div>
    <div className="usage-axis">{[...new Set([0, Math.floor(count/2), count-1])].map(i => <span key={i}>{date(dates[i])}</span>)}</div>
  </div>;
}
