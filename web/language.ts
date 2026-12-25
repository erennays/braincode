export type Language = "en" | "tr";
export type Preference = Language | "auto";

export function parsePreference(value: string | null): Preference {
  return value === "tr" || value === "en" ? value : "auto";
}

export function resolveLanguage(preference: Preference, languages: readonly string[]): Language {
  if (preference !== "auto") return preference;
  for (const language of languages) {
    const base = language.toLowerCase().split("-")[0];
    if (base === "tr" || base === "en") return base;
  }
  return "en";
}
