import type { Held } from "./fileData";

export function firstTitle(body: string, file?: string) {
  const line = body.split(/[\r\n]/).find(value => value.trim()) ?? file ?? "";
  const chars = Array.from(line.trim().replace(/\s+/g, " "));
  const prefix = chars.slice(0, 60).join("");
  if (!chars[60] || chars[60] === " ") return prefix;
  return prefix.slice(0, prefix.lastIndexOf(" ") > 0 ? prefix.lastIndexOf(" ") : prefix.length);
}

export type FirstDraft = { id: string; note?: boolean; body: string; files: Held[]; objective?: string };

export function projectDrafts() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open("braincode.firstDrafts", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("projects");
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
}
