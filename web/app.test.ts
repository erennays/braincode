import { countdown, pace } from "./pace";
import { builtins, contrast, derive, fields, importTheme, repair } from "./themes";
import { fresh } from "./Alerts";
import { mentionAt, mentionText } from "./Mention";
import { diffRows } from "./SideDiff";
import { fileEdit } from "./fileEdit";
import { quoted } from "./Quote";
import { positions } from "./find";
import { applies, combination, conflicts, original, parseBindings, replaceBindings, shortcutOf } from "./shortcuts";
import { searchSettings } from "./settingsIndex";
import { closed, closeTab, openTab, parsePanels, prunePanels, sideChat } from "./panels";
import { eligible } from "./Bulk";
import { agentCopy, agentNotice } from "./agentCopy";
import {
  foldModels, loadChoice, namedModels, parseChoice, parseFavorite, planSupported, readOnlyUnverified, resolveChoice, resumeRoute, saveChoice,
} from "./agents";
import type { Capabilities } from "./workspaceApi";
import { safeName } from "./fileData";
import { ago } from "./ago";
import { dayNames, describe as describePlan, localTime } from "./schedule";
import { visit } from "./trail";
import { reveal, timeline } from "./Steps";
import type { Step } from "./workspaceApi";
import { splitPercent } from "./Split";
import { byActivity, visibleProject } from "./SidebarSettings";
import { changeLabels, normalizeLabel } from "./Labels";
import { loadPins } from "./History";
import { projectColors } from "./projectColors";
import { parseAppearance } from "./Appearance";
import { afterEach, expect, test, vi } from "vitest";
import { checkRelease, getHost } from "./host";
import { parsePreference, resolveLanguage } from "./language";

afterEach(() => vi.unstubAllGlobals());

test("automatic language uses the first supported locale", () => {
  expect(resolveLanguage("auto", ["de-DE", "tr-TR", "en-US"])).toBe("tr");
  expect(resolveLanguage("auto", ["en-GB", "tr"])).toBe("en");
  expect(resolveLanguage(parsePreference("unknown"), [])).toBe("en");
});

test("an explicit language takes priority over system preferences", () => {
  expect(resolveLanguage("tr", ["en"])).toBe("tr");
});

test("a failed host request can be retried", async () => {
  const host = { platform: "linux", architecture: "x86_64", version: "0.1.0" };
  vi.stubGlobal("fetch", vi.fn()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json(host)));
  await expect(getHost()).rejects.toThrow("Host unavailable");
  await expect(getHost()).resolves.toEqual(host);
});

test("an incomplete response cannot report a healthy connection", async () => {
  vi.stubGlobal("fetch", async () => Response.json({ version: "0.1.0" }));
  await expect(getHost()).rejects.toThrow("Invalid host response");
});

test("device settings reject unknown values without losing valid choices", () => {
  const defaults = parseAppearance(null);
  expect(parseAppearance("{")).toEqual(defaults);
  expect(parseAppearance(JSON.stringify({ mode: "system", light: "linen", dark: "unknown", clock: 12, wrap: "false", compact: true })))
    .toEqual({ ...defaults, mode: "system", light: "linen", compact: true });
});

test("project markers only restore palette colors for individual project IDs", () => {
  vi.stubGlobal("localStorage", { getItem: () => '{"1":"pink","2":"unknown","name":"blue","3":"red"}' });
  expect(projectColors()).toEqual({ 1: "pink", 3: "red" });
});

test("message pins keep only positive IDs from the selected conversation", () => {
  vi.stubGlobal("localStorage", { getItem: (key: string) =>
    key === "braincode.pins.12" ? '[4,4,2,"3",-1,0,null,1.2]' : "invalid" });
  expect([...loadPins(12)]).toEqual([4, 2]);
  expect(loadPins(13).size).toBe(0);
});

test("conversation labels normalize whitespace, casing and length in the chosen language", () => {
  expect(normalizeLabel("  İŞ   --   Akışı  ", "tr")).toBe("iş-akışı");
  expect(normalizeLabel("  --   ", "en")).toBe("");
  expect(normalizeLabel("🧭".repeat(28), "en")).toBe("🧭".repeat(24));
});

test("bulk label changes keep each conversation independent", () => {
  const labels = { 1: ["review"], 2: ["work"] };
  const next = changeLabels(labels, [1, 2], "review", true);
  expect(next).toEqual({ 1: ["review"], 2: ["work", "review"] });
  expect(changeLabels(next, [1], "review", false)).toEqual({ 2: ["work", "review"] });
  expect(labels).toEqual({ 1: ["review"], 2: ["work"] });
});

test("recent activity sorts on run updates and breaks same-second ties by message ID", () => {
  const chat = { title: "Example", project: 1, archived: false };
  const chats = [
    { ...chat, id: 3, activity: 20, latest: 5 },
    { ...chat, id: 2, activity: 20, latest: 7 },
    { ...chat, id: 1, activity: 21, latest: 3 },
  ];
  expect(chats.sort(byActivity).map(c => c.id)).toEqual([1, 2, 3]);
});

test("active work overrides empty-project visibility and exceptions take priority over defaults", () => {
  const prefs = { recent: false, hideEmpty: true, exceptions: { 1: "show", 2: "hide" } } as const;
  expect(visibleProject(1, new Set(), prefs)).toBe(true);
  expect(visibleProject(2, new Set([2]), prefs)).toBe(true);
  expect(visibleProject(2, new Set(), { ...prefs, hideEmpty: false })).toBe(false);
  expect(visibleProject(3, new Set(), prefs)).toBe(false);
});

test("the split divider stays in bounds and invalid preferences reset to half", () => {
  expect([-10, 28, 58.8, 72, 100, NaN].map(splitPercent)).toEqual([28, 28, 59, 72, 72, 50]);
});

test("a stored agent choice drops unknown providers and malformed fields", () => {
  expect(parseChoice({ provider: "unknown", model: "a" })).toBeUndefined();
  expect(parseChoice({ provider: "claude", model: 4, effort: "high" })).toEqual({ provider: "claude", access: "ask", model: null, effort: "high" });
  expect(parseFavorite("copilot/vendor/model")).toEqual({ provider: "copilot", id: "vendor/model" });
});

test("a folded model list keeps the selected model visible", () => {
  const models = ["a", "b", "c", "d"].map(id => ({ id }));
  expect(foldModels(models, "d", 2).map(model => model.id)).toEqual(["a", "b", "d"]);
  expect(foldModels(models, "a", 2).map(model => model.id)).toEqual(["a", "b"]);
});

test("the provider default is hidden only when named models exist", () => {
  expect(namedModels([{ id: "default" }, { id: "opus" }])).toEqual([{ id: "opus" }]);
  expect(namedModels([{ id: "default" }])).toHaveLength(1);
});

test("going back and opening another page replaces the forward history", () => {
  const page = (chat: number) => ({ project: 1, chat });
  let trail = [1, 2, 3].reduce((all, chat) => visit(all, page(chat)), visit({ items: [], at: -1 }, page(1)));
  expect(trail.items).toHaveLength(3);
  trail = visit(trail, page(2), -1);
  expect(trail.at).toBe(1);
  expect(visit(trail, page(4))).toEqual({ items: [page(1), page(2), page(4)], at: 2 });
});

test("relative times stay short and clocks that run ahead read as now", () => {
  expect([-50, 59, 60, 7200, 259200, 1814400].map(age => ago(0, age, "tr"))).toEqual(["şimdi", "şimdi", "1 dk", "2 sa", "3 g", "3 hf"]);
});

test("a reply is split where tools ran and hidden direction marks become visible", () => {
  const step = (at: number): Step => ({ kind: "command", title: "ls", status: "done", at });
  expect(timeline("Önce\n\nSonra", [step(4), step(4)])).toEqual(["Önce", [step(4), step(4)], "Sonra"]);
  expect(timeline("", [step(0)])).toEqual([[step(0)]]);
  const blocked: Step = { ...step(0), status: "blocked" };
  const moved: Step = { ...step(0), status: "moved" };
  expect(timeline("", [blocked, blocked, moved, moved])).toEqual([[blocked, moved, moved]]);
  const said: Step = { kind: "message", title: "", detail: "Use tabs", status: "done", at: 4 };
  expect(timeline("Önce\n\nSonra", [step(4), said, step(4)])).toEqual(["Önce", [step(4)], [said], [step(4)], "Sonra"]);
  expect(reveal("rm \u202etxt")).toBe("rm \\u202etxt");
});

test("attachment names keep their extension and lose characters the host rejects", () => {
  expect(safeName('a/b"<c>.txt')).toBe("a_b__c_.txt");
  expect(safeName("x".repeat(300) + ".png")).toMatch(/^x{196}\.png$/);
  expect(safeName("  ")).toBe("file");
});

test("only model preferences cross conversation boundaries, including legacy saved choices", () => {
  const data = new Map<string, string>();
  vi.stubGlobal("localStorage", { getItem: (key: string) => data.get(key), setItem: (key: string, value: string) => data.set(key, value) });
  const choice = { provider: "codex", access: "edit", model: "model", effort: "low" } as const;
  data.set("braincode.agent", JSON.stringify(choice));
  expect(loadChoice(2)?.access).toBe("ask");
  saveChoice(1, choice);
  expect(loadChoice(1)).toEqual(choice);
  expect(loadChoice(2)).toEqual({ ...choice, access: "ask" });
});

import { handoffText } from "./Handoff";

test("handoffs prioritize the task and recent replies without private notes or tool data", () => {
  const row = (body: string, status: string | null = null) =>
    ({ body, status, id: 1, created: 0, model: null, attachments: [{ id: 4, name: "private.txt", mime: "text/plain" }] });
  const messages = [row("private note"), row("task" + "x".repeat(5000)), row("older", "complete"),
    ...Array.from({ length: 8 }, () => [row("more"), row("a".repeat(3000), "complete")]).flat(),
    row("current"), { ...row("latest", "complete"), steps: [{ title: "private tool", kind: "read" as const, status: "done" as const, at: 0 }] },
    row("retry"), row("private partial", "cancelled"), row("private note")];
  const text = handoffText(messages);
  expect(text.length).toBeLessThanOrEqual(12000);
  expect(text).toMatch(/^Original request\ntask/);
  expect(text).toContain("latest");
  expect(text).not.toMatch(/private|older/);
  expect(handoffText([row("private note")])).toBe("");
  expect(handoffText([row("password = fixture"), row("Bearer fixture", "complete")])).not.toContain("fixture");
  expect(handoffText([row("task"), row("private reasoning", "running")])).not.toContain("private");
  const brief = handoffText(messages, true);
  expect(brief.length).toBeLessThan(2500);
  expect(brief).toContain("latest");
  expect(brief).toContain("retry");
  expect(brief).not.toMatch(/private|older|more/);
});

import { alternatives, quota, type Limit } from "./quota";

const sampleLimit: Limit = { provider: "claude", key: "five_hour", name: null, scope: null, minutes: 300,
  used: 82, resets: 200, status: null, updated: 50 };

test("the tightest active allowance wins without confusing model limits or expired windows", () => {
  const limits = [sampleLimit, { ...sampleLimit, used: 100, resets: 100 },
    { ...sampleLimit, used: 100, scope: "opus", resets: 300 }];
  expect(quota(limits, "claude", "claude-sonnet", 100)).toEqual({ reached: false, near: true, remaining: 18, resets: 200 });
  expect(quota(limits, "claude", "claude-opus-1", 100).reached).toBe(true);
  expect(quota(limits, "claude", null, 300).remaining).toBeNull();
  expect(quota([{ ...sampleLimit, used: null, status: "rejected" }], "claude", null, 100).reached).toBe(true);
});

test("only same-family suggestions are preselected", () => {
  const item = { profile: "backup", provider: "codex" as const, model: null, remaining: null, preferred: false,
    source_blocked: true, same: false, verified: false, required: false, version: 1 };
  expect(alternatives([item])).toEqual({family: [], others: [item]});
  const local = {...item, same:true};
  expect(alternatives([item,local]).family[0]).toBe(local);
});

test("saved planning preferences cannot restore broader access", () => {
  const choice = parseChoice({ provider: "codex", model: "small", access: "edit", plan: true });
  expect(choice?.access).toBe("read");
  expect(choice?.plan).toBe(true);
});

import { slashEntries } from "./Slash";

test("slash results match descriptions and separate local actions from provider commands", () => {
  const skills = [{ name: "lint", description: "Check conventions", path: ".claude/skills/lint/SKILL.md", provider: "claude" as const,
    everywhere: false, project: true, enabled: true }];
  expect(slashEntries("claude", [], [{ ...skills[0], enabled: false, project: null }], "lint", "tr", false, true)).toEqual([]);
  expect(slashEntries("codex", [], skills, "lint", "en", false, true)).toEqual([]);
  expect(slashEntries("claude", [], skills, "conventions", "en", false, true)[0].name).toBe("lint");
  const plan = [{ name: "plan", description: "Native" }];
  expect(slashEntries("claude", plan, [], "plan", "en", false, true).map(item => item.kind)).toEqual(["local", "command"]);
  expect(slashEntries("acp", [], [], "plan", "en", false, false)).toEqual([]);
});

test("schedule summaries keep weekday bits and local times", () => {
  expect(dayNames("en").map(({ day, name }) => day + name)).toEqual(["1Mon", "2Tue", "3Wed", "4Thu", "5Fri", "6Sat", "0Sun"]);
  expect(describePlan(1 << 1 | 1, "09:00", "en", "Every day")).toBe("Mon, Sun · 09:00");
  expect(describePlan(127, "09:00", "tr", "Her gün")).toBe("Her gün · 09:00");
  expect(localTime(new Date(2027, 0, 3, 4, 5))).toBe("2027-01-03T04:05");
});

test("only a newer stable GitHub release offers a download", async () => {
  const host = { platform: "linux", architecture: "x86_64", version: "1.9.2" };
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  function check(response: Response) {
    fetch.mockResolvedValueOnce(Response.json(host)).mockResolvedValueOnce(response);
    return checkRelease();
  }
  const release = (tag_name: string, prerelease = false) => Response.json({ tag_name, prerelease, draft: false });
  await expect(check(release("v1.10.0"))).resolves.toEqual({ version: "1.10.0" });
  expect(fetch).toHaveBeenLastCalledWith("https://api.github.com/repos/erennays/braincode/releases/latest",
    expect.objectContaining({ credentials: "omit", redirect: "error" }));
  await expect(check(release("1.9.2"))).resolves.toBe("current");
  await expect(check(release("v1.8.99"))).resolves.toBe("current");
  await expect(check(release("v2.0.0-beta"))).rejects.toThrow();
  await expect(check(release("v2.0.0", true))).rejects.toThrow();
  await expect(check(new Response(null, { status: 404 }))).resolves.toBe("unpublished");
  await expect(check(new Response(null, { status: 403 }))).rejects.toThrow();
});

test("bulk actions count only applicable conversations", () => {
  const chat = { id: 1, project: 1, title: "Main", activity: 0, latest: 0, archived: false };
  const child = { ...chat, id: 2, parent: 1, pinned: true };
  const running = { ...chat, id: 3, running: true, exempt: true };
  const all = [chat, child, running];
  expect(eligible(all, "move")).toEqual([chat]);
  expect(eligible([...all, { ...chat, project: 2 }, { ...chat, linked: true }], "move", 2)).toEqual([chat]);
  expect(eligible(all, "archive")).toEqual([chat, child]);
  expect(eligible(all, "unpin")).toEqual([child]);
  expect(eligible(all, "pin")).toEqual([chat, running]);
  expect(eligible(all, "include")).toEqual([running]);
});

const baseCaps: Capabilities = {
  verifiedReadOnly: "supported", plan: "supported", steering: "unsupported", switchAccessLive: false, subagents: false,
  models: "unknown", effort: "unknown", images: "unknown", commands: "unknown",
  questions: "unsupported", asyncQuestions: "unsupported", contextWindow: "unknown",
  usage: "unsupported", sessionResume: "unsupported",
  textAttachments: true, localHistoryEdit: true, localFork: true,
};

test("switching from plan mode to an unsupported provider disables plan without widening access", () => {
  const unsupportedPlan: Capabilities = { ...baseCaps, plan: "unsupported", verifiedReadOnly: "partial" };
  const switched = resolveChoice(
    { provider: "codex", plan: true, access: "read", model: "small", effort: "high" },
    { provider: "antigravity", access: "edit", model: null },
    unsupportedPlan,
    false,
  );
  expect(switched).toEqual({
    choice: { provider: "antigravity", plan: undefined, access: "read", model: null, effort: undefined },
    planDisabled: true,
  });
  expect(planSupported(unsupportedPlan)).toBe(false);
  expect(planSupported({ ...baseCaps, plan: "unknown" })).toBe(false);
  expect(planSupported({ ...baseCaps, plan: "partial" })).toBe(false);
  expect(planSupported({ ...baseCaps, verifiedReadOnly: "unknown" })).toBe(false);
  expect(planSupported(baseCaps)).toBe(true);
  expect(readOnlyUnverified(unsupportedPlan)).toBe(true);
  expect(readOnlyUnverified(baseCaps)).toBe(false);
});

test("provider readiness and error notices have both English and Turkish copy", () => {
  for (const key of ["permissionDenied", "networkError", "modelRequired", "planDisabled", "readOnlyUnverified", "authUnknown", "authNeeded", "modelStale", "emptyModelList", "refreshModels", "clearModel"] as const) {
    expect(agentNotice("en", key)).not.toBe(agentCopy.en.failed);
    expect(agentNotice("tr", key)).not.toBe(agentCopy.tr.failed);
  }
});

import { trust, isTrusted, rememberModels, knownModels, favoritesKey } from "./agents";
import { profileChoices, profileKey } from "./Profiles";

test("the profile picker shows only when an agent leaves something to choose", () => {
  const row = (id: string, provider: "codex" | "claude", config = 1) =>
    ({ id, provider, name: id, enabled: true, all: true, projects: [], version: 1, config });
  const codex = row("codex", "codex"), work = row("work", "codex"), claude = row("claude", "claude");
  expect(profileChoices([codex, claude], "codex", "codex")).toEqual([]);
  expect(profileChoices([codex, work, claude], "codex", "codex")).toEqual([codex, work]);
  expect(profileChoices([work, claude], "codex", "codex")).toEqual([work]);
  expect(profileChoices([row("work", "codex", 2)], "codex", "work")).toHaveLength(1);
});

test("trust, model caches and favorites never cross profile revisions or project grants", () => {
  const data = new Map<string,string>();
  vi.stubGlobal("localStorage", { getItem: (key:string) => data.get(key), setItem: (key:string, value:string) => data.set(key,value) });
  const p = {id:"one",provider:"acp",config:1,version:1,name:"A",all:false,projects:[1],enabled:true} as const;
  const key = profileKey({...p,projects:[1]});
  const revised = profileKey({...p,projects:[1],config:2});
  trust(key,"folder",1);
  trust(key,"first",-1);
  expect(isTrusted(key,"second",-1)).toBe(true);
  expect(isTrusted(key,"second",1)).toBe(false);
  expect(isTrusted(key,"folder",1)).toBe(true);
  expect(isTrusted(key,"folder",2)).toBe(false);
  rememberModels(key, [{id:"model",name:"Name"}]);
  for (const other of [revised,"two"]) {
    expect(isTrusted(other,"folder",1)).toBe(false);
    expect(knownModels(other)).toBeUndefined();
    expect(favoritesKey(other)).not.toBe(favoritesKey(key));
  }
  vi.unstubAllGlobals();
});

test("a reviewed queue resume never reconnects and sends without its handoff", () => {
  const live = { access: "ask", session: "current" } as const;
  expect(resumeRoute(live, "read", "current")).toBe("review");
  expect(resumeRoute(undefined, "read", "current")).toBe("review");
  expect(resumeRoute(live, "ask", "previous")).toBe("review");
  expect(resumeRoute(live, "ask", "current")).toBe("send");
  expect(resumeRoute(live, "read")).toBe("connect");
  expect(resumeRoute(live, "ask")).toBe("send");
});

import { firstTitle } from "./firstDraft";

test("a conversation takes a short Unicode title from the first nonempty line or attachment", () => {
  expect(firstTitle("\n\t \r\n  İki   kelime\t daha \nignored")).toBe("İki kelime daha");
  expect(firstTitle("   ", "deneme.txt")).toBe("deneme.txt");
  expect(firstTitle("word ".repeat(11) + "another")).toBe("word ".repeat(11).trim());
  expect(firstTitle("🙂".repeat(61))).toBe("🙂".repeat(60));
});

test("panel tabs belong to one conversation and disappear with it", () => {
  let view = openTab(openTab(openTab(closed, "files"), "terminal"), "side:7");
  view = openTab(view, "side:9");
  expect(view).toEqual({ tabs: ["files", "terminal", "side:9"], active: "side:9", open: true });
  expect(openTab(view, "files").tabs).toEqual(view.tabs);
  expect(closeTab(view, "side:9").active).toBe("terminal");
  expect(closeTab(view, "files").active).toBe("side:9");
  const last = closeTab(openTab(closed, "files"), "files");
  expect([last.tabs, last.active, last.open]).toEqual([[], undefined, true]);
  const saved = parsePanels(JSON.parse(JSON.stringify({ 1: view, p2: openTab(closed, "brain"), 3: { tabs: ["side", "shell", "files"], active: "shell" }, x: view, 4: null })));
  expect(Object.keys(saved)).toEqual(["1", "3", "p2"]);
  expect(saved[3]).toEqual({ tabs: ["files"], active: "files", open: false });
  expect(prunePanels(saved, new Set([1]), new Set([5]))).toEqual({ 1: closeTab(view, "side:9") });
  expect([sideChat("side:9"), sideChat("files"), sideChat("side:0")]).toEqual([9, undefined, undefined]);
});

test("settings search covers both languages and either kind of i", () => {
  expect(searchSettings("yazı tipi")).toEqual(["font"]);
  expect(searchSettings("YAZI TİPİ")).toEqual(["font"]);
  expect(searchSettings("message FONT")).toEqual(["font"]);
  expect(searchSettings("koyu tema")[0]).toBe("dark");
  expect(searchSettings("arsiv")).toContain("archive");
  expect(searchSettings("qr")).toEqual(["devices"]);
  expect([searchSettings("  "), searchSettings("zzz")]).toEqual([[], []]);
});

test("shortcuts read letters by meaning, ignore AltGr and leave plain typing alone", () => {
  const press = (key: string, code: string, held: string[] = [], apple = false) => shortcutOf({ key, code,
    ctrlKey: held.includes("ctrl"), metaKey: held.includes("meta"), altKey: held.includes("alt"), shiftKey: held.includes("shift"),
    getModifierState: name => held.includes(name) }, apple);
  expect(press("k", "KeyK", ["ctrl"])).toBe("palette");
  expect(press("k", "KeyK", ["meta"], true)).toBe("palette");
  expect(press("k", "KeyK", ["ctrl"], true)).toBeUndefined();
  expect(press("˜", "KeyN", ["alt"], true)).toBe("newChat");
  expect(press("/", "Digit7", ["ctrl", "shift"])).toBe("shortcuts");
  expect(press("b", "KeyB", ["ctrl", "alt"])).toBe("panel");
  expect(press("b", "KeyB", ["ctrl", "alt", "AltGraph"])).toBeUndefined();
  expect(press("ArrowUp", "ArrowUp", ["alt"])).toBe("previous");
  expect(press("3", "Digit3", ["ctrl"])).toBe(3);
  expect([press("k", "KeyK"), press("k", "KeyK", ["ctrl", "shift"]), press("3", "Digit3", ["ctrl", "alt"])]).toEqual([undefined, undefined, undefined]);
});

test("find keeps offsets in the original text", () => {
  const text = "Işık İSTANBUL café ışık 🙂 ISIK";
  expect(positions(text, "ışık")).toEqual([0, 19, 27]);
  expect(positions(text, "istanbul")).toEqual([5]);
  expect(text.slice(...[positions(text, "cafe")[0], 18] as [number, number])).toBe("café");
  expect([positions(text, " "), positions("aaaa", "aa"), positions("aaaa", "a", 2)]).toEqual([[], [0, 2], [0, 1]]);
});

test("a side-by-side change pairs removed and added lines", () => {
  const rows = diffRows(["diff --git a/x b/x", "--- a/x", "+++ b/x", "@@ -3,4 +3,3 @@ fn", " same", "--- old", "-gone", "+new", " end", "\\ No newline at end of file"]);
  expect(rows.slice(4)).toEqual([
    { left: { n: 3, text: "same", kind: " " }, right: { n: 3, text: "same", kind: " " } },
    { left: { n: 4, text: "-- old", kind: "-" }, right: { n: 4, text: "new", kind: "+" } },
    { left: { n: 5, text: "gone", kind: "-" }, right: undefined },
    { left: { n: 6, text: "end", kind: " " }, right: { n: 5, text: "end", kind: " " } },
  ]);
});

test("editing a file keeps its line endings", () => {
  const edit = fileEdit("a\r\nb\r\n");
  expect([edit.text, edit.possible, edit.restore("a\nc\n")]).toEqual(["a\nb\n", true, "a\r\nc\r\n"]);
  expect(fileEdit("a\nb").restore("a\nc")).toBe("a\nc");
  expect(fileEdit("a\r\nb\nc").possible).toBe(false);
});

test("quoted text stays one block and leaves room for an answer", () => {
  expect(quoted(" first\n\nsecond ")).toBe("> first\n>\n> second\n\n");
});

test("a file name is offered only right after an @ that starts a word", () => {
  expect(mentionAt("fix @src/ma", 11)).toEqual({ start: 4, query: "src/ma" });
  expect(mentionAt("@", 1)).toEqual({ start: 0, query: "" });
  expect(mentionAt("mail me@home", 12)).toBeUndefined();
  expect(mentionAt("@done next", 10)).toBeUndefined();
  expect(mentionText("my notes.md")).toBe('@"my notes.md" ');
});

test("only news from other conversations raises an alert", () => {
  const before = { 1: { message: 4, status: "working" }, 2: { message: 6, status: "finished" } } as const;
  expect(fresh(before, { 1: { message: 4, status: "finished" }, 2: { message: 6, status: "finished" } })).toEqual([1]);
  expect(fresh(before, { 1: { message: 4, status: "working" }, 2: { message: 9, status: "finished" } })).toEqual([2]);
});

test("device bindings reject damaged maps, move keys, respect focus and reset", () => {
  const key = { key: "F8", code: "F8", ctrlKey: false, altKey: false, metaKey: false, shiftKey: false };
  const binding = { id: "usage", keys: "F8", when: "idle" } as const;
  const composer = { ...binding, id: "theme", when: "composer" } as const;
  expect(conflicts(binding, composer)).toBe(false);
  expect(conflicts(binding, { ...composer, when: "panel" })).toBe(true);
  expect(applies("composer", { composer: true, typing: true, terminal: false, panel: false })).toBe(true);
  expect(applies("idle", { composer: false, typing: true, terminal: true, panel: true })).toBe(false);
  for (const rows of [null, [binding, binding], [{ ...binding, keys: "a" }], [{ ...binding, when: "unknown" }]]) {
    expect(parseBindings({ version: 1, rows })).toBe(original);
  }
  expect(parseBindings({ rows: [] })).toBe(original);
  expect(combination({ ...key, key: "ş", ctrlKey: true }, false)).toBe("Mod Ş");
  try {
    replaceBindings(parseBindings({ version: 1, rows: [binding, composer] }));
    expect(shortcutOf(key)).toBe("usage");
    replaceBindings([{ ...binding, id: "palette" }]);
    expect(shortcutOf(key)).toBe("palette");
  } finally { replaceBindings(original); }
  expect(shortcutOf(key)).toBeUndefined();
});


test("themes accept only a complete bounded hex palette and derive every surface", () => {
  const { name, mode, colors } = builtins[0];
  const theme = { name, mode, colors };
  expect(importTheme(JSON.stringify(theme))).toEqual(theme);
  for (const bad of [{ css: "" }, { name: "x".repeat(41) }, { mode: "auto" }, { colors: { ...colors, url: "#" } },
    { colors: { ...colors, ink: "url(https://example.org)" } }, { colors: { ...colors, line: undefined } }]) {
    expect(importTheme(JSON.stringify({ ...theme, ...bad }))).toBeUndefined();
  }
  expect(importTheme(" ".repeat(2048) + JSON.stringify(theme))).toBeUndefined();
  for (const item of builtins) {
    const vars = derive(item.colors);
    for (const key of [...fields, "field", "edge", "hover", "selected", "primary", "button-text", "quiet"]) expect(vars[key]).toBeTruthy();
    expect(repair(item.colors)).toEqual(item.colors);
  }
  expect(contrast("#000000", "#ffffff")).toBe(21);
  const fixed = repair({ ...colors, ink: colors.canvas, rail: "#ffffff" });
  for (const bg of [fixed.rail, fixed.canvas, fixed.panel]) expect(contrast(bg, fixed.ink)).toBeGreaterThanOrEqual(4.5);
});

test("window pace uses the report time and stops projecting stale or incomplete data", () => {
  const window = { used: 50, minutes: 60, resets: 4000, updated: 1300, status: null };
  expect(pace(window, 1300)).toEqual({ state: "ahead", used: 50, elapsed: 25, estimate: 2200 });
  expect(pace(window, 1360).estimate).toBe(2200);
  expect(pace({ ...window, used: 10 }, 1300).state).toBe("onPace");
  expect(pace({ ...window, used: 80 }, 1300).state).toBe("near");
  expect(pace({ ...window, used: null, status: "rejected" }, 1300).state).toBe("reached");
  expect(pace(window, 4000)).toEqual({ state: "waiting" });
  for (const patch of [{ used: null }, { used: 100 }, { minutes: null }, { resets: null }, { updated: 400 }, { updated: 1400 }]) {
    expect(pace({ ...window, ...patch }, 1300).estimate).toBeUndefined();
  }
  expect(pace({ ...window, used: 30 }, 2201).estimate).toBeUndefined();
  expect(countdown(8040, "en")).toBe("2 h 14 min");
  expect(countdown(1, "tr")).toBe("1 dk");
  expect(countdown(384900, "tr")).toBe("4 gün 10 sa");
  expect(countdown(-1, "en")).toBe("0 min");
});

test("quota continuation needs an eligible target and puts unknown allowance last", async () => {
  const { suggested } = await import("./QuotaNotice");
  const a = {provider:"codex" as const, profile:"a", model:null, remaining:20, source_blocked:true,
    same:true, preferred:false, verified:true, required:false, version:1};
  const b = {...a,profile:"b",same:false,remaining:90};
  expect(suggested([{...a,required:true}],false)).toBeUndefined();
  expect(suggested([b,a],false)).toEqual(a);
  expect(suggested([b,{...a,remaining:null,preferred:true}],false)).toEqual(b);
  expect(suggested([a,{...b,preferred:true}],false)?.profile).toBe("b");
});

test("tray is desktop-only and asks before stopping running conversations", async () => {
  const { listenToTray } = await import("./WindowControls");
  expect(searchSettings("tray")).toEqual([]);
  const invoke = vi.fn(async () => true);
  const window = Object.assign(new EventTarget(), { __TAURI_INTERNALS__: { invoke } });
  vi.stubGlobal("window", window);
  const ask = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal("confirm", ask);
  vi.stubGlobal("alert", vi.fn());
  const cleanup = listenToTray("tr");
  expect(searchSettings("sistem tepsisinde")).toContain("tray");
  expect(invoke).toHaveBeenCalledWith("tray_settings", {language:"tr"});
  window.dispatchEvent(new Event("braincode-explain"));
  expect(invoke).toHaveBeenLastCalledWith("tray_settings", {action:"hide"});
  const quit = () => window.dispatchEvent(new CustomEvent("braincode-quit",{detail:3}));
  quit();
  expect(ask).toHaveBeenCalledWith(expect.stringContaining("3 sohbette"));
  expect(invoke).toHaveBeenLastCalledWith("tray_settings", {action:"cancel"});
  quit();
  expect(invoke).toHaveBeenLastCalledWith("tray_settings", {action:"quit"});
  cleanup?.();
  quit();
  expect(ask).toHaveBeenCalledTimes(2);
});

import { recentSearches } from "./recentSearches";
import { updateVersion } from "./Updates";

test("recent searches validate, trim, promote repeats and keep the latest eight", () => {
  expect(recentSearches({ query: "no" })).toEqual([]);
  expect(recentSearches([null, 5, " ", "a", " ok ", "x".repeat(257)])).toEqual(["ok"]);
  expect(recentSearches(["abc", "DEF"], " def ")).toEqual(["def", "abc"]);
  expect(recentSearches(["01","02","03","04","05","06","07","08"], "09")).toEqual(["09","01","02","03","04","05","06","07"]);
});

test("the sidebar update action needs a known newer release", () => {
  expect(updateVersion(true, { version: "2.1.0" })).toBe("2.1.0");
  expect(updateVersion(false, { version: "2.1.0" })).toBeUndefined();
  expect(updateVersion(true, "current")).toBeUndefined();
  expect(updateVersion(true, "failed")).toBeUndefined();
});

import { pickerProjects, retainedFilter } from "./pickerProjects";

test("project picker puts the current project before standalone and pinned rows, filtering paths too", () => {
  const projects = [1,2,3,4].map(id => ({ id, name: "App " + id, folder: "/work/" + id, shared: false, archived: id === 4, pinned: id === 3 }));
  const ids = (current?: number, query = "") => pickerProjects(projects, current, query, "en").map(p => p.id);
  expect(ids(2)).toEqual([2, -1, 3, 1]);
  expect(ids()).toEqual([-1, 3, 1, 2]);
  expect(ids(2, "APP work/1")).toEqual([1]);
  expect(ids(2, "absent")).toEqual([]);
  expect(pickerProjects([], undefined, "", "tr")[0].name).toBe("Proje yok");
});

test("earlier shortcuts gain standalone unless the key is already assigned", () => {
  const custom = { id: "palette", keys: "Mod Y", when: "always" };
  const upgraded = parseBindings({ version: 2, rows: [custom] });
  expect(upgraded).toContainEqual(custom);
  expect(upgraded).toContainEqual({ id: "standalone", keys: "Mod Alt N", when: "outside" });
  expect(parseBindings({ version: 1, rows: [{ ...custom, keys: "Mod Alt N" }] }).some(b => b.id === "standalone")).toBe(false);
  expect(parseBindings({ version: 3, rows: [] })).toEqual([]);
});

test("a sidebar filter survives refresh but clears on removal, archive or navigation elsewhere", () => {
  const project = { id: 2, name: "Active", folder: "/app", pinned: false, archived: false, shared: false };
  expect(retainedFilter(2, [project], null)).toBe(2);
  expect(retainedFilter(2, [project], 2)).toBe(2);
  expect(retainedFilter(2, [project], 3)).toBeUndefined();
  expect(retainedFilter(2, [], null)).toBeUndefined();
  expect(retainedFilter(2, [{ ...project, archived: true }], null)).toBeUndefined();
});
