export const colors = {
  red: { en: "Red", tr: "Kırmızı" },
  orange: { en: "Orange", tr: "Turuncu" },
  yellow: { en: "Yellow", tr: "Sarı" },
  green: { en: "Green", tr: "Yeşil" },
  blue: { en: "Blue", tr: "Mavi" },
  purple: { en: "Purple", tr: "Mor" },
  pink: { en: "Pink", tr: "Pembe" },
};
export type Color = keyof typeof colors;
export const choices = Object.keys(colors) as Color[];
export const colorKey = "braincode.projectColors";

export function projectColors(): Record<number, Color> {
  try {
    const saved = JSON.parse(localStorage.getItem(colorKey) ?? "{}");
    return Object.fromEntries(Object.entries(saved).filter(
      ([id, color]) => /^\d+$/.test(id) && choices.includes(color as Color),
    )) as Record<number, Color>;
  } catch { return {}; }
}
