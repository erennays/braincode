import * as Effect from "effect/Effect";
import { beforeEach, expect, vi } from "vite-plus/test";
import { it } from "@effect/vitest";

const native = vi.hoisted(() => ({
  listeners: new Map<string, () => void>(),
  started: new Set<number>(),
  nextId: 1,
}));

vi.mock("electron", () => ({
  app: {
    on: (event: string, listener: () => void) => native.listeners.set(event, listener),
    removeListener: (event: string) => native.listeners.delete(event),
  },
  powerSaveBlocker: {
    start: () => {
      const id = native.nextId++;
      native.started.add(id);
      return id;
    },
    stop: (id: number) => {
      native.started.delete(id);
    },
    isStarted: (id: number) => native.started.has(id),
  },
}));

import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { SET_PREVENT_SLEEP_CHANNEL } from "../channels.ts";
import { installSleepBlocker, type PowerSaveBlockerAdapter } from "./sleepBlocker.ts";

beforeEach(() => {
  vi.clearAllMocks();
  native.listeners.clear();
  native.started.clear();
  native.nextId = 1;
});

it.effect("starts and stops powerSaveBlocker idempotently and cleans up on quit/disposal", () =>
  Effect.gen(function* () {
    const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
    const startSpy = vi.fn(() => {
      const id = native.nextId++;
      native.started.add(id);
      return id;
    });
    const stopSpy = vi.fn((id: number) => {
      native.started.delete(id);
    });
    const adapter: PowerSaveBlockerAdapter = {
      start: startSpy,
      stop: stopSpy,
      isStarted: (id) => native.started.has(id),
    };

    yield* Effect.scoped(
      Effect.gen(function* () {
        yield* installSleepBlocker(adapter);
        const handler = handlers.get(SET_PREVENT_SLEEP_CHANNEL)!;
        const event = { sender: { id: 1 } };

        yield* Effect.promise(() => Promise.resolve(handler(event, { prevent: true })));
        yield* Effect.promise(() => Promise.resolve(handler(event, { prevent: true })));
        expect(startSpy).toHaveBeenCalledTimes(1);
        expect(native.started.size).toBe(1);

        yield* Effect.promise(() => Promise.resolve(handler(event, { prevent: false })));
        expect(stopSpy).toHaveBeenCalledTimes(1);
        expect(native.started.size).toBe(0);

        yield* Effect.promise(() => Promise.resolve(handler(event, { prevent: true })));
        expect(startSpy).toHaveBeenCalledTimes(2);
        expect(native.started.size).toBe(1);

        native.listeners.get("before-quit")!();
        expect(stopSpy).toHaveBeenCalledTimes(2);
        expect(native.started.size).toBe(0);

        yield* Effect.promise(() => Promise.resolve(handler(event, { prevent: true })));
        expect(native.started.size).toBe(1);
      }),
    ).pipe(
      Effect.provide([
        ElectronApp.layer,
        DesktopIpc.layerTest({
          handle: (channel, handler) => {
            handlers.set(channel, handler);
          },
          removeHandler: (channel) => {
            handlers.delete(channel);
          },
          on: vi.fn(),
          removeAllListeners: vi.fn(),
        }),
      ]),
    );

    expect(native.started.size).toBe(0);
    expect(handlers.size).toBe(0);
  }),
);
