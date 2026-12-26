import { choices, type Color } from "./projectColors";
import type { Provider } from "./workspaceApi";

/** BrainCode draws its own marks. Provider logos need permission from their owners. */
const marks: Record<Provider, [string, Color]> = {
  codex: ["Cx", "green"], claude: ["Cl", "orange"], antigravity: ["Ag", "blue"], copilot: ["Co", "purple"], acp: ["AC", "yellow"],
};

export function initials(name: string) {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = words.length > 1 ? words.slice(0, 2).map(word => Array.from(word)[0]) : Array.from(words[0] ?? "?").slice(0, 2);
  return letters.join("").toLocaleUpperCase("en");
}

export function ProviderBadge({ provider }: { provider: Provider }) {
  const [text, color] = marks[provider];
  return <span className="badge round" data-accent={color} aria-hidden="true">{text}</span>;
}

export function ProjectBadge({ id, name, color }: { id: number; name: string; color?: Color }) {
  return <span className="badge" data-accent={color ?? choices[id % choices.length]} aria-hidden="true">{initials(name)}</span>;
}
