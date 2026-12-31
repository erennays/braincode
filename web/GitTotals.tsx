import type { Language } from "./language";

export type Comparison = { lines?: [number, number]; history: unknown[] };

export function GitTotals({ summary, language }: { summary: Comparison; language: Language }) {
  const tr = language === "tr";
  const base = summary.history.length ? "HEAD" : tr ? "boş ağaç" : "empty tree";
  return <small className="line-count" title={tr ? "Takip edilen dosyalardaki net değişiklikler" : "Net changes in tracked files"}>
    <span className="truncate">vs {base}</span>
    {summary.lines ? <><span data-kind="+">+{summary.lines[0]}</span><span data-kind="-">−{summary.lines[1]}</span></> : "—"}
  </small>;
}
