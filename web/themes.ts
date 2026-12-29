export const fields = ["canvas", "rail", "panel", "ink", "muted", "accent", "line", "error"] as const;
export type Colors = Record<typeof fields[number], string>;
export type Theme = { name: string; mode: "dark" | "light"; colors: Colors };
export type Custom = Theme & { id: string };

function preset(name: string, mode: Theme["mode"], palette: string): Theme {
  const [canvas, rail, panel, ink, muted, accent, line, error] = palette.split(" ").map(value => "#" + value);
  return { name, mode, colors: { canvas, rail, panel, ink, muted, accent, line, error } };
}
export const presets = {
  black: preset("Black", "dark", "000000 000000 111112 ededee a09fa1 79aeff 1f1f21 ffaaa7"),
  charcoal: preset("Charcoal", "dark", "19191a 131314 212122 ededee a09fa1 79aeff 303031 ffaaa7"),
  slate: preset("Slate", "dark", "191f28 131921 212935 ededee a09fa1 9fc6e3 313c49 ffaaa7"),
  cove: preset("Moon Cove", "dark", "101f22 0b171a 192d30 e2f2ed a3bdb6 71dfbe 32494b ff968d"),
  plum: preset("Plum Ink", "dark", "241d2c 1b1621 31273a f7eaf6 bfaecb e9a7e0 473951 ff998b"),
  paper: preset("Paper", "light", "fdfdfc f4f4f3 ffffff 202021 53535a 174eb4 dededb aa2924"),
  linen: preset("Linen", "light", "fbf7ef f2ede3 fffdf8 202021 53535a 174eb4 e3dccf aa2924"),
  mist: preset("Harbor Mist", "light", "f2f7fb e4eef6 fcfdff 1b3043 4a6475 166387 c8d9e5 af3348"),
};
export const builtins = Object.entries(presets).map(([id, item]) => ({ ...item, id }));
export const hex = /^#[0-9a-f]{6}$/i;

export function importTheme(text: string): Theme | undefined {
  if (text.length > 2048 || new TextEncoder().encode(text).length > 2048) return;
  try {
    const item = JSON.parse(text);
    if (Object.keys(item).sort().join() !== "colors,mode,name" || !["dark", "light"].includes(item.mode)
      || typeof item.name !== "string" || !item.name.trim() || item.name.length > 40 || /[\p{C}]/u.test(item.name)
      || Object.keys(item.colors).length !== fields.length
      || !fields.every(key => typeof item.colors[key] === "string" && hex.test(item.colors[key]))) return;
    return { name: item.name.trim(), mode: item.mode, colors: item.colors };
  } catch { return; }
}

export function savedThemes(items: unknown): Custom[] {
  if (!Array.isArray(items)) return [];
  const result: Custom[] = [];
  for (const item of items) {
    if (!item || typeof item.id !== "string" || !/^custom-[a-f0-9-]{36}$/.test(item.id) || result.some(t => t.id === item.id)) continue;
    const { id, ...data } = item;
    const theme = importTheme(JSON.stringify(data));
    if (theme) result.push({ id, ...theme });
  }
  return result;
}

function luminance(value: string) {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) / 255)
    .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return r * 0.2126 + g * 0.7152 + b * 0.0722;
}
export function contrast(a: string, b: string) {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export const readable = (background: string) => contrast(background, "#ffffff") >= 4.5 ? "#ffffff" : "#000000";
export function repair(colors: Colors) {
  const result = { ...colors };
  for (const key of ["ink", "muted"] as const) {
    if (contrast(colors[key], colors.canvas) < 4.5) result[key] = readable(colors.canvas);
  }
  for (const key of ["rail", "panel"] as const) {
    if ([result.ink, result.muted].some(text => contrast(text, result[key]) < 4.5)) result[key] = colors.canvas;
  }
  return result;
}

export function derive(c: Colors): Record<string, string> {
  const mix = (a: string, b: string, amount: number) => `color-mix(in srgb, ${a} ${amount}%, ${b})`;
  return { ...c, field: mix(c.canvas, c.panel, 60), hover: mix(c.ink, c.panel, 9), edge: mix(c.ink, c.line, 18),
    quiet: mix(c.ink, c.muted, 45), selected: mix(c.accent, c.panel, 17), primary: c.accent,
    "button-text": readable(c.accent), "primary-hover": mix(c.accent, c.ink, 92),
    "danger-ink": readable(c.error), "danger-hover": mix(c.error, c.ink, 92),
    problem: mix(c.error, c.panel, 10), "problem-edge": mix(c.error, c.panel, 45), "problem-ink": c.ink,
    highlight: mix(c.accent, c.canvas, 34), message: c.ink, disabled: c.line, "disabled-ink": c.muted,
    insertion: mix(c.accent, "#29ac68", 35), deletion: c.error };
}
