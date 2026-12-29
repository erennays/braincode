import type { Language } from "./language";
import type { Limit } from "./quota";

export function countdown(seconds: number, language: Language) {
  const minutes = Math.max(0, Math.ceil(seconds / 60));
  const h = Math.floor(minutes / 60);
  if (h >= 24) return Math.floor(h / 24) + (language === "tr" ? " gün " : " d ") + h % 24 + (language === "tr" ? " sa" : " h");
  return (h ? h + (language === "tr" ? " sa " : " h ") : "") + minutes % 60 + (language === "tr" ? " dk" : " min");
}

export function pace(w: Pick<Limit, "used" | "minutes" | "resets" | "updated" | "status">, now: number) {
  const { resets, minutes, updated } = w;
  if (resets !== null && resets <= now) return { state: "waiting" } as const;
  const used = w.status === "rejected" ? 100 : w.used === null ? undefined : Math.min(100, Math.max(0, w.used));
  const duration = minutes && minutes > 0 ? minutes * 60 : undefined;
  const start = resets && duration ? resets - duration : undefined;
  const elapsed = start !== undefined && duration && now >= start ? 100 * (now - start) / duration : undefined;
  const recent = updated <= now && now - updated <= 900;
  const end = used && used < 100 && recent && start !== undefined && updated > start
    ? start + (updated - start) * 100 / used : undefined;
  const estimate = end && resets && end < resets && end > now ? end : undefined;
  const state = used === 100 ? "reached" : w.status === "allowed_warning" || (used ?? 0) >= 80 ? "near"
    : used === undefined ? "unknown" : elapsed === undefined || !recent || start === undefined || updated <= start ? "reported"
    : used > elapsed ? "ahead" : "onPace";
  return { state, used, elapsed, estimate } as const;
}
