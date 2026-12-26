import { readDevice, writeDevice } from "./device";
import type { AgentStatus, Provider } from "./workspaceApi";

export const providers = ["codex", "claude", "antigravity", "copilot", "acp"] as const;
export const providerNames: Record<Provider, string> = {
  codex: "Codex", claude: "Claude", antigravity: "Antigravity", copilot: "Copilot", acp: "ACP",
};
export type Model = AgentStatus["models"]["choices"][number];
export type Choice = { provider: Provider; model: string | null; effort?: string };

const isProvider = (value: unknown): value is Provider => providers.includes(value as Provider);
const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

export function parseChoice(value: unknown): Choice | undefined {
  const data = value as Partial<Choice> | null;
  if (!isProvider(data?.provider)) return undefined;
  return {
    provider: data.provider,
    model: typeof data.model === "string" ? data.model : null,
    effort: typeof data.effort === "string" ? data.effort : undefined,
  };
}

export const loadChoice = (chat: number) =>
  parseChoice(readDevice("agent." + chat)) ?? parseChoice(readDevice("agent"));

export function saveChoice(chat: number, choice: Choice) {
  writeDevice("agent." + chat, choice);
  writeDevice("agent", choice);
}

/** The last list each CLI reported, so models can be chosen before a session starts. */
export function knownModels(provider: Provider): Model[] | undefined {
  const saved = readDevice("models." + provider);
  if (!Array.isArray(saved)) return undefined;
  return saved.filter(item => typeof item?.id === "string" && typeof item.name === "string").map(item => ({
    id: item.id, name: item.name, efforts: strings(item.efforts),
    defaultEffort: typeof item.defaultEffort === "string" ? item.defaultEffort : undefined,
  }));
}
export const rememberModels = (provider: Provider, models: Model[]) => writeDevice("models." + provider, models);

const trustKey = (provider: Provider, folder: string) => provider + ":" + folder;
export const isTrusted = (provider: Provider, folder: string) =>
  strings(readDevice("trusted")).includes(trustKey(provider, folder));
export function trust(provider: Provider, folder: string) {
  writeDevice("trusted", [...new Set([...strings(readDevice("trusted")), trustKey(provider, folder)])]);
}

export const favoriteKey = (provider: Provider, model: string) => provider + "/" + model;
export const loadFavorites = () => strings(readDevice("favorites"))
  .filter(item => isProvider(item.slice(0, item.indexOf("/"))));
export function parseFavorite(value: string) {
  const split = value.indexOf("/");
  return { provider: value.slice(0, split) as Provider, id: value.slice(split + 1) };
}

/** Keeps the selected model visible while a long list is folded. */
export function foldModels<T extends { id: string }>(models: T[], selected: string | null, limit = 6) {
  const visible = models.slice(0, limit);
  const current = models.slice(limit).find(model => model.id === selected);
  return current ? [...visible, current] : visible;
}
