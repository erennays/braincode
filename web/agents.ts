import { standalone } from "./standalone";
import { readDevice, writeDevice } from "./device";
import type { Access, AgentStatus, Capabilities, Provider, ProviderReadiness } from "./workspaceApi";

export const providers = ["codex", "claude", "antigravity", "copilot", "acp"] as const;
export const providerNames: Record<Provider, string> = {
  codex: "Codex", claude: "Claude", antigravity: "Antigravity", copilot: "Copilot", acp: "ACP",
};
export type Model = AgentStatus["models"]["choices"][number];
export const accessLevels = ["read", "ask", "edit"] as const;
export type Choice = { reviewModel?: boolean; profile?: string; plan?: boolean; provider: Provider; access: Access; model: string | null; effort?: string };

const isProvider = (value: unknown): value is Provider => providers.includes(value as Provider);
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export function parseChoice(value: unknown): Choice | undefined {
  const data = value as Partial<Choice> | null;
  if (!isProvider(data?.provider)) return undefined;
  return {
    provider: data.provider,
    ...(data.reviewModel === true ? {reviewModel:true} : {}),
    ...(data.profile !== undefined ? {profile: typeof data.profile === "string" ? data.profile : ""} : {}),
    ...(data.plan === true ? { plan: true } : {}),
    access: data.plan === true ? "read" : accessLevels.includes(data.access as Access) ? data.access! : "ask",
    model: typeof data.model === "string" ? data.model : null,
    effort: typeof data.effort === "string" ? data.effort : undefined,
  };
}

export function loadChoice(chat: number, inherit = true): Choice | undefined {
  const saved = parseChoice(readDevice("agent." + chat));
  if (saved || !inherit) return saved;
  const previous = parseChoice(readDevice("agent"));
  return previous && { ...previous, access: "ask" };
}

export function saveChoice(chat: number, choice: Choice) {
  writeDevice("agent." + chat, choice);
  writeDevice("agent", { ...choice, plan: undefined, access: "ask" });
}

/** The last list each CLI reported, so models can be chosen before a session starts. */
export function knownModels(provider: string): Model[] | undefined {
  const saved = readDevice("models." + provider);
  if (!Array.isArray(saved)) return undefined;
  return saved.filter(item => typeof item?.id === "string" && typeof item.name === "string").map(item => ({
    id: item.id, name: item.name, efforts: strings(item.efforts),
    defaultEffort: typeof item.defaultEffort === "string" ? item.defaultEffort : undefined,
    images: typeof item.images === "boolean" ? item.images : undefined,
  }));
}
export const rememberModels = (provider: string, models: Model[]) => writeDevice("models." + provider, models);

// Folders of conversations without a project start empty, so one answer covers them all.
const trustKey = (profile: string, folder: string, project: number) =>
  JSON.stringify([profile, project, project === standalone ? "" : folder]);
export const isTrusted = (provider: string, folder: string, project: number) =>
  strings(readDevice("trusted")).includes(trustKey(provider, folder, project));
export function trust(provider: string, folder: string, project: number) {
  writeDevice("trusted", [...new Set([...strings(readDevice("trusted")), trustKey(provider, folder, project)])]);
}

export const favoriteKey = (provider: Provider, model: string) => provider + "/" + model;
export const favoritesKey = (profile?: string) => profile && !isProvider(profile) ? "favorites." + profile : "favorites";
export const loadFavorites = (profile?: string) => strings(readDevice(favoritesKey(profile)))
  .filter(item => isProvider(item.slice(0, item.indexOf("/"))));
export function parseFavorite(value: string) {
  const split = value.indexOf("/");
  return { provider: value.slice(0, split) as Provider, id: value.slice(split + 1) };
}

export function providerReadiness(agent: AgentStatus | undefined, provider: Provider): ProviderReadiness | undefined {
  return agent?.providers?.find(item => item.id === provider);
}

export function providerCapabilities(agent: AgentStatus | undefined, provider: Provider): Capabilities | undefined {
  if (agent && agent.phase !== "offline" && agent.provider === provider) return agent.capabilities;
  return providerReadiness(agent, provider)?.capabilities;
}

export const planSupported = (capabilities: Capabilities | undefined) =>
  capabilities?.plan === "supported" && capabilities.verifiedReadOnly === "supported";

export const readOnlyUnverified = (capabilities: Capabilities | undefined) =>
  !!capabilities && capabilities.verifiedReadOnly !== "supported";

export const subagentSupported = (agent: AgentStatus | undefined, provider: Provider) =>
  providerCapabilities(agent, provider)?.subagents ?? (provider === "codex" || provider === "claude");

/** Adjusts selection when switching providers or modes without ever widening permissions. */
export function resolveChoice(
  current: Choice,
  next: Choice,
  capabilities: Capabilities | undefined,
  child: boolean,
): { choice: Choice; planDisabled: boolean } {
  const switching = (next.profile ?? next.provider) !== (current.profile ?? current.provider);
  let adjusted: Choice = switching ? { ...next, access: current.access === "read" ? "read" : "ask", effort: undefined } : { ...next };
  if (child) adjusted = { ...adjusted, access: "read" };
  const wantsPlan = adjusted.plan ?? (current.plan === true);
  if (wantsPlan) {
    if (capabilities && !planSupported(capabilities)) {
      return { choice: { ...adjusted, plan: undefined, access: "read" }, planDisabled: true };
    }
    adjusted = { ...adjusted, plan: true, access: "read" };
  }
  return { choice: adjusted, planDisabled: false };
}

export function resumeRoute(
  ready: Pick<AgentStatus, "access" | "session"> | undefined,
  access: Access,
  reviewedSession?: string,
) {
  if (reviewedSession !== undefined && (ready?.session !== reviewedSession || ready.access !== access)) {
    return "review";
  }
  return ready?.access === access ? "send" : "connect";
}

/** Codex sets its sandbox per message. Other agents fix their tools at launch, so leaving or entering read-only restarts them. */
export const permits = (session: AgentStatus, access: Access) =>
  session.access === access
  || (session.capabilities?.switchAccessLive ?? session.provider === "codex")
  || (session.access !== "read" && access !== "read");

/** Claude lists its own default beside the models it can point to. Choosing nothing already means that. */
export const namedModels = <T extends { id: string }>(models: T[]) =>
  models.length > 1 ? models.filter(model => model.id !== "default") : models;

/** Keeps the selected model visible while a long list is folded. */
export function foldModels<T extends { id: string }>(models: T[], selected: string | null, limit = 6) {
  const visible = models.slice(0, limit);
  const current = models.slice(limit).find(model => model.id === selected);
  return current ? [...visible, current] : visible;
}
