import { useEffect, useState } from "react";
import type { Alternative, Provider } from "./workspaceApi";

export type Limit = {
  quota?: string;
  provider: Provider; key: string; name: string | null; minutes: number | null;
  used: number | null; resets: number | null; status: string | null; updated: number;
  scope: string | null;
};

export function quota(limits: Limit[], provider: Provider, model: string | null, now: number, source: string = provider) {
  const id = model?.toLowerCase();
  const active = limits.filter(limit => {
    if ((limit.quota ?? limit.provider) !== source || limit.provider !== provider || (limit.resets !== null && limit.resets <= now)) return false;
    const scope = limit.scope?.toLowerCase();
    return !scope || id === scope || (provider === "claude" && id?.split("-").includes(scope));
  });
  const full = active.filter(w => w.status === "rejected" || (w.used ?? 0) >= 100);
  const warning = active.filter(w => w.status === "allowed_warning" || (w.used ?? 0) >= 80);
  const affected = full.length ? full : warning;
  const resets = affected.length && affected.every(w => w.resets !== null)
    ? Math.max(...affected.map(w => w.resets!)) : null;
  const remaining = active.length && active.every(w => w.used !== null)
    ? Math.max(0, 100 - Math.max(0, ...active.map(w => w.used!))) : null;
  return { reached: !!full.length, near: !full.length && !!warning.length, remaining, resets };
}

export function alternatives(options: Alternative[]) {
  return { family: options.filter(o => o.same), others: options.filter(o => !o.same) };
}

export function useQuotaTime(limits: Limit[]) {
  const [, tick] = useState(0);
  const now = Date.now() / 1000;
  const next = Math.min(...limits.flatMap(w => w.resets && w.resets > now ? [w.resets] : []));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => tick(n => n + 1), Math.min(2147483647, Math.max(0, next * 1000 - Date.now()) + 50));
    return () => clearTimeout(timer);
  }, [next]);
  return now;
}
