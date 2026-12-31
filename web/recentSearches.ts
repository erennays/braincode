export function recentSearches(stored: unknown, query = ""): string[] {
  const rows: string[] = [];
  const seen = new Set<string>();
  for (const entry of [query, ...(Array.isArray(stored) ? stored.slice(0, 8) : [])]) {
    if (typeof entry !== "string") continue;
    const text = entry.trim();
    const key = text.toLowerCase();
    if (text.length < 2 || text.length > 256 || seen.has(key)) continue;
    rows.push(text);
    seen.add(key);
    if (rows.length === 8) break;
  }
  return rows;
}
