import type { Attachment } from "./workspaceApi";

export const maxFiles = 8;
const maxText = 256 * 1024;
const maxImage = 3.5 * 1024 * 1024;
const maxSide = 2000;
const direct = ["image/png", "image/jpeg", "image/gif", "image/webp"];

export type Held = Attachment & { key: number };
let keys = 0;

/** Unsent files survive a switch between conversations, like the draft text. */
const held = new Map<number, Held[]>();
export const heldFiles = (chat: number) => held.get(chat) ?? [];
export function holdFiles(chat: number, files: Held[]) {
  if (files.length) held.set(chat, files);
  else held.delete(chat);
}

export const safeName = (name: string) =>
  Array.from(name.replace(/[\\/"<>\p{Cc}]/gu, "_")).slice(-200).join("").trim() || "file";

const encode = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
  reader.onerror = () => reject(new Error("fileUnsupported"));
  reader.readAsDataURL(blob);
});

/** Agents reject very large images, so they are scaled down before leaving the page. */
async function image(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("fileUnsupported"); });
  try {
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= maxImage && direct.includes(file.type)) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("fileUnsupported");
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, "image/jpeg", .86));
    if (!blob || blob.size > maxImage) throw new Error("fileLarge");
    return blob;
  } finally { bitmap.close(); }
}

export async function prepare(file: File): Promise<Held> {
  const name = safeName(file.name);
  if (file.type.startsWith("image/") && file.type !== "image/svg+xml") {
    if (file.size > 60 * 1024 * 1024) throw new Error("fileLarge");
    const blob = await image(file);
    return { key: ++keys, name, mime: blob.type, data: await encode(blob) };
  }
  if (file.size > maxText) throw new Error("fileLarge");
  try {
    const data = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    if (!data.includes("\0")) return { key: ++keys, name, mime: "text/plain", data };
  } catch { /* Not a text file. */ }
  throw new Error("fileUnsupported");
}
