import { post, type Access, type Provider } from "./workspaceApi";

export type Plan = {
  profile?: string;
  name: string; project: number; chat: number | null; body: string; provider: Provider; model: string | null;
  access: Access; days: number; time: string; enabled: boolean;
};
export type Schedule = Plan & {
  id: number; version: number; next: number | null;
  runs: { id: number; created: number; chat: number | null; status: string }[];
};
type Entry = [id: number, version: number];
export type ScheduleAction =
  | { type: "list" }
  | { type: "save"; entry: Entry | null; plan: Plan }
  | { type: "enable"; entry: Entry; value: boolean }
  | { type: "remove" | "run"; entry: Entry };

export const schedules = (action: ScheduleAction, signal?: AbortSignal) => post<Schedule[]>("schedules", action, signal);

/** Sunday is bit 0 on the host. Weeks start on Monday here. */
export const weekdays = [1, 2, 3, 4, 5, 6, 0];
export const everyDay = 127;

export function dayNames(language: string) {
  const format = new Intl.DateTimeFormat(language, { weekday: "short", timeZone: "UTC" });
  // 2023-01-01 was a Sunday.
  return weekdays.map(day => ({ day, name: format.format(Date.UTC(2023, 0, 1 + day)) }));
}

/** A date and time field value in local time. */
export function localTime(date: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function describe(days: number, time: string, language: string, everyDayText: string) {
  if (!days) return new Date(time).toLocaleString(language, { dateStyle: "medium", timeStyle: "short" });
  const names = dayNames(language).filter(({ day }) => days >> day & 1).map(({ name }) => name);
  return (days === everyDay ? everyDayText : names.join(", ")) + " · " + time;
}
