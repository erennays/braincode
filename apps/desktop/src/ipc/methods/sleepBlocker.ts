import * as Electron from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as DesktopIpc from "../DesktopIpc.ts";
import { SET_PREVENT_SLEEP_CHANNEL } from "../channels.ts";

const PreventSleepPayload = Schema.Struct({
  prevent: Schema.Boolean,
});

export interface PowerSaveBlockerAdapter {
  readonly start: (type: "prevent-app-suspension" | "prevent-display-sleep") => number;
  readonly stop: (id: number) => void;
  readonly isStarted: (id: number) => boolean;
}

const defaultAdapter: PowerSaveBlockerAdapter = {
  start: (type) => Electron.powerSaveBlocker.start(type),
  stop: (id) => Electron.powerSaveBlocker.stop(id),
  isStarted: (id) => Electron.powerSaveBlocker.isStarted(id),
};

function releasePowerSaveBlocker(adapter: PowerSaveBlockerAdapter, id: number): void {
  try {
    if (adapter.isStarted(id)) {
      adapter.stop(id);
    }
  } catch (error) {
    Effect.runSync(Effect.logWarning("Could not stop powerSaveBlocker", error));
  }
}

function startPowerSaveBlocker(adapter: PowerSaveBlockerAdapter): number | null {
  try {
    return adapter.start("prevent-app-suspension");
  } catch (error) {
    Effect.runSync(Effect.logWarning("Could not start powerSaveBlocker", error));
    return null;
  }
}

export const installSleepBlocker = Effect.fn("desktop.ipc.installSleepBlocker")(function* (
  adapter: PowerSaveBlockerAdapter = defaultAdapter,
) {
  const ipc = yield* DesktopIpc.DesktopIpc;
  const app = yield* ElectronApp.ElectronApp;

  let blockerId: number | null = null;

  const release = () => {
    if (blockerId === null) return;
    const id = blockerId;
    blockerId = null;
    releasePowerSaveBlocker(adapter, id);
  };

  const apply = (prevent: boolean) => {
    if (!prevent) {
      release();
      return;
    }
    if (blockerId !== null && adapter.isStarted(blockerId)) return;
    blockerId = startPowerSaveBlocker(adapter);
  };

  yield* ipc.handle(
    DesktopIpc.makeIpcMethod({
      channel: SET_PREVENT_SLEEP_CHANNEL,
      payload: PreventSleepPayload,
      result: Schema.Void,
      handler: ({ prevent }) => Effect.sync(() => apply(prevent)),
    }),
  );

  yield* app.on("before-quit", release);
  yield* Effect.addFinalizer(() => Effect.sync(release));
});
