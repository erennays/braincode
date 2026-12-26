import type { Language } from "./language";

const units = {
  en: { now: "now", m: "m", h: "h", d: "d", w: "w" },
  tr: { now: "şimdi", m: "dk", h: "sa", d: "g", w: "hf" },
};

export function ago(time: number, now: number, language: Language) {
  const t = units[language];
  const minutes = Math.floor((now - time) / 60);
  if (minutes < 1) return t.now;
  if (minutes < 60) return minutes + " " + t.m;
  if (minutes < 1440) return Math.floor(minutes / 60) + " " + t.h;
  if (minutes < 20160) return Math.floor(minutes / 1440) + " " + t.d;
  return Math.floor(minutes / 10080) + " " + t.w;
}
