import { changeLabels, normalizeLabel } from "./Labels";
import { loadPins } from "./History";
import { projectColors } from "./projectColors";
import { parseAppearance } from "./Appearance";
import { afterEach, expect, test, vi } from "vitest";
import { getHost } from "./host";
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
