import { useSyncExternalStore } from "react";
import { post, type Attachment } from "./workspaceApi";
import type { Held } from "./fileData";

type Draft = { body: string; files: Held[]; state: "loading" | "saved" | "saving" | "failed" | "stale" };
const open = new Map<number, DraftStore>();

/** Keep pending writes alive while navigating between chats. Serialize edits per chat. */
class DraftStore {
  private data: Draft = { body: "", files: [], state: "loading" };
  private version = 0;
  get savedVersion() { return this.data.state === "saved" ? this.version : undefined; }
  private persisted: Held[] = [];
  private listeners = new Set<() => void>();
  private saving = false;
  private timer?: number;
  constructor(readonly target: { project: number; chat: number; folder: string }) {}
  read = () => this.data;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    if (this.listeners.size === 1) {
      if (this.data.state === "loading") void this.load();
      window.addEventListener("pagehide", this.flush);
    }
    return () => {
      this.listeners.delete(listener);
      if (!this.listeners.size) {
        window.removeEventListener("pagehide", this.flush);
        this.flush();
        this.release();
      }
    };
  };
  private release() {
    if (!this.listeners.size && this.data.state === "saved" && open.get(this.target.chat) === this) {
      open.delete(this.target.chat);
    }
  }
  private update(change: Partial<Draft>) {
    this.data = { ...this.data, ...change };
    this.listeners.forEach(listener => listener());
  }
  private loading = false;
  load = async () => {
    if (this.loading || this.saving) return;
    this.loading = true;
    this.update({ state: "loading" });
    try {
      const row = await post<{ version: number; body: string; files: Attachment[] }>("draft", this.target);
      this.version = row.version;
      this.persisted = row.files.map((file, i) => ({ ...file, key: -1 - i }));
      this.update({ body: row.body, files: this.persisted, state: "saved" });
      this.release();
    } catch { this.update({ state: "stale" }); }
    finally { this.loading = false; }
  };
  async compare(input: object) {
    if (this.data.state !== "saved" || this.loading || this.saving) throw new Error("pendingDrafts");
    this.loading = true;
    this.update({ state: "loading" });
    try {
      await post("compare", { ...this.target, ...input, type: "launch", version: this.version }, undefined, 60000);
    } finally {
      this.loading = false;
      await this.load();
    }
  }
  async transfer(row?: { id: string; expired: boolean }) {
    if (this.data.state !== "saved" || this.loading || this.saving) throw new Error("pendingDrafts");
    this.loading = true;
    this.update({ state: "loading" });
    try {
      await post("shelf", { ...this.target, version: this.version, ...(row
        ? { type: "restore", id: row.id, expired: row.expired } : { type: "save" }) });
    } finally {
      this.loading = false;
      await this.load();
    }
  }
  edit = (change: Partial<Pick<Draft, "body" | "files">>) => {
    if (this.data.state === "loading" || this.data.state === "stale") return;
    this.update({ ...change, state: "saving" });
    clearTimeout(this.timer);
    if (change.files || !change.body) this.flush();
    else this.timer = window.setTimeout(this.flush, 160);
  };
  flush = () => {
    clearTimeout(this.timer);
    if (this.saving || !["saving", "failed"].includes(this.data.state)) return;
    this.saving = true;
    const snapshot = this.data;
    const files = snapshot.files === this.persisted ? undefined : snapshot.files;
    void post<{ version: number }>("draft", { ...this.target, version: this.version, body: snapshot.body, files })
      .then(row => {
        this.version = row.version;
        this.persisted = snapshot.files;
        if (this.data === snapshot) this.update({ state: "saved" });
      })
      .catch(error => this.update({ state: error.message === "stale" ? "stale" : "failed" }))
      .finally(() => {
        this.saving = false;
        if (this.data.state === "saving") this.flush();
        this.release();
      });
  };
}

export function useDraft(project: number, chat: number, folder: string) {
  let store = open.get(chat);
  if (!store || store.target.project !== project || store.target.folder !== folder) {
    store = new DraftStore({ project, chat, folder });
    open.set(chat, store);
  }
  return { ...useSyncExternalStore(store.subscribe, store.read), store };
}

export function appendDraft(chat: number, value: string) {
  const store = open.get(chat);
  if (!store) return false;
  const { body, state } = store.read();
  if (state === "loading" || state === "stale") return false;
  const next = body ? body + "\n" + value : value;
  if (next.length > 120000) return false;
  store.edit({ body: next });
  return true;
}

export function emptyDraft(chat: number) {
  const draft = open.get(chat)?.read();
  return draft?.state === "saved" && !draft.body && !draft.files.length;
}

export async function reloadDraft(chat: number) {
  if (emptyDraft(chat)) await open.get(chat)?.load();
}

export function draftReady(chat: number) {
  const store = open.get(chat);
  return !store || store.read().state === "saved";
}

export function draftsSaved() {
  for (const store of open.values()) {
    store.flush();
    if (store.read().state !== "saved") return false;
  }
  return true;
}
