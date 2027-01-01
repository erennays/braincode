import type { Limit } from "./quota";
export type Project = {
  chat?: number;
  id: number;
  name: string;
  folder: string;
  pinned: boolean;
  shared: boolean;
  archived: boolean;
};
export type Chat = { branch_of?: number | null; pinned?: boolean; exempt?: boolean; running?: boolean; linked?: boolean; parent?: number; folder?: string; id: number; title: string; project: number; archived: boolean; activity: number; latest: number;
  shelf?: "settled" | "snoozed" | "unread"; until?: number };
export type ProjectAction = { id: number; name: string; icon: string; command: string };
export type Selection = { project: number | null; chat: number | null };
type Kind = "command" | "edit" | "read" | "search" | "other";
export type Step = {
  kind: Kind | "message"; title: string; detail?: string; at: number;
  status: "allowed" | "running" | "done" | "failed" | "declined" | "stopped" | "blocked" | "moved";
};
export type AttachmentInfo = { id: number; name: string; mime: string };
export type Attachment = { name: string; mime: string; data: string };
export type Approval = { id: number; kind: Kind; title: string; detail: string; reason: string | null; repeats?: boolean };
export type Access = "read" | "ask" | "edit";
export type Snapshot = Selection & {
  objective?: { text: string; paused: boolean } | null;
  boundaries?: number[];
  revision: number;
  root: string | null;
  projects: Project[];
  chats: Chat[];
  available: boolean;
  repository: boolean;
  actions: ProjectAction[];
  editors: string[];
  messages: { profile?: string; objective?: string; plan?: boolean; checkpoint?: string; id: number; body: string; created: number; status: string | null; model: string | null; seconds?: number; steps?: Step[]; attachments?: AttachmentInfo[] }[];
};
export type Action =
  | { type: "objective"; text: string | null; paused: boolean }
  | { type: "moveChat"; bulk?: boolean; destination: number; keep: boolean }
  | { type: "load" | "removeChat" | "removeProject" }
  | { type: "add"; init?: boolean; name: string; folder: string | null; shared: boolean }
  | { type: "edit"; name: string; folder: string; shared: boolean }
  | { type: "root"; folder: string | null }
  | { type: "archiveChat" | "archiveProject" | "pin" | "pinChat" | "completionException"; value: boolean }
  | { type: "newChat" | "rename"; first?: import("./firstDraft").FirstDraft; parent?: number; title: string; checkout?: { kind: "new"; base: string; branch: string } | { kind: "existing"; folder: string } }
  | { type: "recall"; message: number; latest: number; rewind: boolean }
  | { type: "fork"; message: number; title: string }
  | { type: "shelve"; kind: "settled" | "snoozed" | "unread" | null; until?: number }
  | { type: "saveCommand"; id: number | null; name: string; icon: string; command: string }
  | { type: "removeCommand"; id: number }
  | { type: "message"; body: string };

export async function post<T>(endpoint: string, data: unknown, signal?: AbortSignal, limit = 12000): Promise<T> {
  const body = JSON.stringify(data);
  const response = await fetch("/api/" + endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-BrainCode-Client": "web" },
    body,
    keepalive: endpoint === "draft" && document.visibilityState === "hidden" && body.length < 16000,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(limit)]) : AbortSignal.timeout(limit),
  });
  if (!response.ok) throw new Error(await response.json().catch(() => "invalid"));
  return response.json();
}

export const browse = (path: string) =>
  post<{ path: string; parent: string | null; children: string[] }>("folders", path);

export function workspace(action: Action, selection: Selection, revision?: number) {
  return post<Snapshot>("workspace", { ...selection, action, revision });
}

export function lastSelection(): Selection {
  try {
    const data = JSON.parse(localStorage.getItem("braincode.selection") ?? "null");
    if (Number.isSafeInteger(data?.project)) {
      return { project: data.project, chat: Number.isSafeInteger(data.chat) ? data.chat : null };
    }
  } catch { /* Device preferences are optional. */ }
  return { project: null, chat: null };
}

export const openEditor = (project: Project, editor: string, path?: string) =>
  post<true>("editor", { project: project.id, chat: project.chat, folder: project.folder, editor, path });

export type MessageHit = {
  id: number;
  chat: number;
  project: number;
  before: string;
  matched: string;
  after: string;
  start: number;
};
export const searchMessages = (query: string, language: string, signal: AbortSignal) =>
  post<{ hits: MessageHit[]; more: boolean }>("search", { query, language }, signal);

export type Provider = "acp" | "codex" | "claude" | "antigravity" | "copilot";
export type Support = "supported" | "partial" | "unsupported" | "unknown";
export type AuthState = "authenticated" | "required" | "unsupported" | "unknown";
export type InstallState = "installed" | "missing" | "unconfigured" | "invalidPath" | "permissionDenied";
export type Capabilities = {
  verifiedReadOnly: Support;
  plan: Support;
  switchAccessLive: boolean;
  steering: Support;
  subagents: boolean;
  models: Support;
  effort: Support;
  images: Support;
  commands: Support;
  questions: Support;
  asyncQuestions: Support;
  contextWindow: Support;
  usage: Support;
  sessionResume: Support;
  textAttachments: boolean;
  localHistoryEdit: boolean;
  localFork: boolean;
};
export type ProviderReadiness = {
  id: Provider;
  install: InstallState;
  auth: AuthState;
  error: string | null;
  capabilities: Capabilities;
};
export type Answer = { files?: Attachment[]; selected: number[]; text: string };
export type QuestionForm = { asynchronous: boolean; id: number; questions: {
  question: string; multiple: boolean; options: { label: string; description?: string | null }[];
}[] };
export type Command = { name: string; description: string };
export type Alternative = {
  profile: string; provider: Provider; model: string | null; remaining: number | null;
  source_blocked: boolean; same: boolean; preferred: boolean; verified: boolean; required: boolean; version: number;
};
export type AgentStatus = {
  method?: string | null;
  billing_required?: boolean;
  session?: string | null;
  selection_version: number;
  alternatives: Alternative[];
  version?: string | null; profile?: string; selected?: string | null; profiles?: import("./Profiles").Profile[];
  children?: { model?: string | null; seconds?: number | null; ended?: number | null; comparison?: { id: string; title: string; model: string; effort: string | null; elapsed: number;
    tokens: number | null; message: number | null; ask: boolean; cleaned: boolean }; folder: string; approvals: Approval[]; id: number; phase: string; profile?: string | null; question: QuestionForm | null; result: string | null }[];
  commands: Command[];
  question: QuestionForm | null;
  context: { used: number; size: number } | null;
  turns: number;
  mcp_warnings?: [string, "variable" | "command" | "unsupported" | "failed" | "limit"][];
  omitted_skills?: number;
  planning: boolean;
  limits: Limit[];
  queue: { objective?: string; profile: string | null; id: number; body: string; files: number; provider: Provider; model: string | null; access: Access; plan: boolean }[];
  provider: Provider;
  access: Access;
  stopping?: boolean;
  steering?: number[];
  /** When the limit that stopped this open session resets. */
  renews?: number | null;
  renewing?: boolean;
  approvals: Approval[];
  images: boolean;
  acp: string | null;
  codex: string | null;
  claude: string | null;
  antigravity: string | null;
  copilot: string | null;
  providers: ProviderReadiness[];
  capabilities: Capabilities;
  effort: string | null;
  phase: "offline" | "connecting" | "ready" | "running";
  error: string | null;
  models: { current: string | null; choices: { id: string; name: string; efforts?: string[]; defaultEffort?: string; images?: boolean }[] };
};
export type AgentAction = {profile?: string; previous?: string} & (
  | { type: "confirmBilling"; session: string; method: string }
  | { type: "inspect"; model: string | null }
  | { type: "continueQuota"; continuation: { target: Alternative; expected: number; model: string | null;
    access: Access; plan: boolean; queue: number[]; summary: string; draft_version?: number; body?: string; files?: Attachment[] } }
  | { type: "selectFallback"; model: string | null; expected: number; target: Alternative }
  | { type: "answer"; id: number; answers: Answer[] }
  | { type: "enqueue"; body: string; files: Attachment[]; steer?: boolean }
  | { type: "changeQueue"; id: number; operation: "first" | "edit" | "remove" | "steer"; body?: string }
  | { type: "resume"; id: number; handoff?: import("./Handoff").Transfer }
  | { type: "forceStop"; session: string }
  | { type: "renew"; value: boolean }
  | { type: "fresh"; session?: string | null }
  | { type: "status" | "rescan" | "cancel" }
  | { type: "disconnect"; idle_only?: boolean }
  | { type: "connect"; provider: Provider; access: Access }
  | { type: "decide"; id: number; allow: boolean; always?: boolean }
  | { type: "prompt"; draft_version?: number; provider?: Provider; plan?: boolean; handoff?: import("./Handoff").Transfer; body: string; model: string | null; effort?: string; access: Access; files: Attachment[] });

export const agentRequest = (state: Snapshot, action: AgentAction) =>
  post<AgentStatus>("agent", { project: state.project, chat: state.chat, revision: state.revision, ...action }, undefined, action.type === "continueQuota" ? 90000 : undefined);
