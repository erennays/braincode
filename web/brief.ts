import { agentNotice } from "./agentCopy";
import type { Language } from "./language";
import { firstTitle } from "./firstDraft";
import { post, workspace, type Chat, type Snapshot } from "./workspaceApi";

/** Asks the agent of a conversation for one short text. This uses a little of its allowance. */
export const brief = (kind: "title" | "commit", project: number, chat: number, folder: string) =>
  post<{ text: string }>("brief", { kind, project, chat, folder }, undefined, 130_000).then(result => result.text);

export function briefFailure(cause: unknown, language: Language) {
  const key = cause instanceof Error ? cause.message : "";
  if (key === "profileUnavailable") return language === "tr" ? "Önce bu sohbette bir ajana mesaj gönder." : "Send a message to an agent in this conversation first.";
  if (key === "forbidden") return language === "tr" ? "Bu ajan yalnız okuyacağını garanti edemediği için öneri istenmiyor." : "Suggestions are off for this agent because it cannot guarantee read-only work.";
  if (key === "billingRequired") return agentNotice(language, key);
  if (key === "quota") return agentNotice(language, "quota");
  if (key === "running") return language === "tr" ? "Başka bir öneri hazırlanıyor. Biraz sonra dene." : "Another suggestion is being written. Try again shortly.";
  return language === "tr" ? "Ajan öneri yazamadı. Tekrar dene." : "The agent could not write a suggestion. Try again.";
}

/** A long name that was cut from the first message, after the first answer. */
export function wantsTitle(view: Snapshot, chat: Chat) {
  const [first, reply] = view.messages;
  return view.messages.length === 2 && reply.status === "complete" && !chat.parent && chat.title.length > 32 && chat.title === firstTitle(first.body);
}

export async function shorten(chat: Chat, folder: string) {
  const title = await brief("title", chat.project, chat.id, folder);
  const target = { project: chat.project, chat: chat.id };
  const now = await workspace({ type: "load" }, target);
  // Someone may have named it while the agent was writing.
  if (now.chats.find(item => item.id === chat.id)?.title !== chat.title) return now;
  return workspace({ type: "rename", title }, target, now.revision);
}
