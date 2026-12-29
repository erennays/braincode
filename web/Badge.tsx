import { choices, type Color } from "./projectColors";

export function initials(name: string) {
  const words = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const letters = words.length > 1 ? words.slice(0, 2).map(word => Array.from(word)[0]) : Array.from(words[0] ?? "?").slice(0, 2);
  return letters.join("").toLocaleUpperCase("en");
}

export function ProjectBadge({ id, name, color }: { id: number; name: string; color?: Color }) {
  return <span className="badge" data-accent={color ?? choices[Math.abs(id) % choices.length]} aria-hidden="true">{initials(name)}</span>;
}
