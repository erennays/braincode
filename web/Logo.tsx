import { Icon } from "./Icon";
import type { Provider } from "./workspaceApi";

// Plain letters and colors of our own. Provider artwork needs each owner's permission.
const letters: Record<Exclude<Provider, "acp">, string> = { claude: "CC", codex: "CX", antigravity: "AG", copilot: "CP" };

export function ProviderLogo({ provider }: { provider: Provider }) {
  if (provider === "acp") return <span className="provider-logo"><Icon name="terminal" /></span>;
  return <span className="provider-logo" data-provider={provider} aria-hidden="true">{letters[provider]}</span>;
}
