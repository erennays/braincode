import {
  BrainVaultError,
  type BrainGuardChooseFolderInput,
  type BrainGuardRestoreInput,
  type CommandId,
} from "@t3tools/contracts";
import { leavesFolder } from "@t3tools/shared/brainGuard";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { ServerConfig } from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { expandVaultPath } from "./BrainVault.ts";
import { holdingFolder, moveToFreeName } from "./BrainGuardWatcher.ts";

export { holdingFolder };

const isBrainVaultError = Schema.is(BrainVaultError);

const invalidPath = (message: string) => new BrainVaultError({ message, code: "invalid_path" });

const inside = (path: Path.Path, root: string, target: string) =>
  !leavesFolder(path.relative(root, target));

const TransfersJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));
const decodeTransfers = Schema.decodeUnknownEffect(TransfersJson);
const encodeTransfers = Schema.encodeEffect(TransfersJson);

/** Where held entries went when a code folder was chosen, keyed by their holding path. */
const transfersFile = (path: Path.Path, stateDir: string, threadId: string) =>
  `${holdingFolder(path, stateDir, threadId)}.moves.json`;

const ioError = (message: string) => (cause: unknown) =>
  new BrainVaultError({ message: `${message}: ${String(cause)}`, code: "io_error" });

/** Where a path really is, through symlinks of its nearest existing ancestor. */
const realLocation = Effect.fn("BrainGuardFolders.realLocation")(function* (target: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const rest: Array<string> = [];
  let current = path.resolve(target);
  while (true) {
    const real = yield* fs.realPath(current).pipe(Effect.orElseSucceed(() => null));
    if (real !== null) return path.join(real, ...rest.toReversed());
    const parent = path.dirname(current);
    if (parent === current) return path.resolve(target);
    rest.push(path.basename(current));
    current = parent;
  }
});

const vaultContext = Effect.fn("BrainGuardFolders.vaultContext")(function* () {
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const setting = yield* (yield* ServerSettings.ServerSettingsService).getSettings.pipe(
    Effect.map((settings) => settings.brainVaultPath),
    Effect.orElseSucceed(() => ""),
  );
  const vault = expandVaultPath(setting, home, path);
  if (vault === null) {
    return yield* new BrainVaultError({
      message: "Brain vault folder is not configured yet.",
      code: "not_configured",
    });
  }
  const vaultReal = yield* realLocation(vault);
  const expand = (target: string) => expandVaultPath(target, home, path) ?? path.resolve(target);
  const insideVault = Effect.fn("BrainGuardFolders.insideVault")(function* (target: string) {
    return inside(path, vaultReal, yield* realLocation(target));
  });
  return { expand, insideVault };
});

/**
 * Makes `path` the Brain thread's code folder: tracked by its project, so agents may write there,
 * and given whatever the guard was holding for the thread.
 */
export const chooseFolder = Effect.fn("BrainGuardFolders.chooseFolder")(
  function* (input: BrainGuardChooseFolderInput & { readonly commandId: CommandId }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { expand, insideVault } = yield* vaultContext();
    const thread = yield* (yield* ProjectionStore.ProjectionStoreV2).findThread(input.threadId);
    if (thread === null || thread.projectId !== input.projectId) {
      return yield* invalidPath("This chat does not belong to that project.");
    }
    const folder = expand(input.path);
    if (yield* insideVault(folder)) {
      return yield* invalidPath("Choose a folder outside your Brain vault.");
    }
    const { stateDir } = yield* ServerConfig;
    if (inside(path, yield* realLocation(path.resolve(stateDir)), yield* realLocation(folder))) {
      return yield* invalidPath("Choose a folder outside BrainCode's own data.");
    }
    yield* fs
      .makeDirectory(folder, { recursive: true })
      .pipe(Effect.mapError(ioError(`Could not create "${folder}"`)));
    yield* (yield* ProjectService.ProjectService)
      .update({
        commandId: input.commandId,
        projectId: input.projectId,
        trackFolders: [{ path: folder, name: path.basename(folder) }],
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new BrainVaultError({
              message: `Could not add "${folder}" to the project: ${cause.message}`,
              code: "io_error",
            }),
        ),
      );
    const holding = holdingFolder(path, stateDir, thread.id);
    if (yield* fs.exists(holding)) {
      const file = transfersFile(path, stateDir, thread.id);
      const transfers = yield* readTransfers(file);
      for (const name of yield* fs.readDirectory(holding)) {
        const held = path.join(holding, name);
        transfers[held] = yield* moveToFreeName(held, path.join(folder, name));
        // Saved after each move, so a later failure does not lose the ones already made.
        yield* fs.writeFileString(file, yield* encodeTransfers(transfers));
      }
      // The emptied folder stays: a sweep in progress may still be putting a file there.
    }
    return { path: folder };
  },
  Effect.mapError((cause) =>
    isBrainVaultError(cause) ? cause : ioError("Could not move the held files")(cause),
  ),
);

const readTransfers = Effect.fn("BrainGuardFolders.readTransfers")(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;
  const text = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => "{}"));
  const transfers: Record<string, string> = {
    ...(yield* decodeTransfers(text).pipe(Effect.orElseSucceed(() => ({})))),
  };
  return transfers;
});

/** Where a held entry is now: moved by itself, or inside a folder that moved whole. */
const transferredTo = (
  path: Path.Path,
  transfers: Readonly<Record<string, string>>,
  held: string,
): string | undefined => {
  for (let part = held; path.dirname(part) !== part; part = path.dirname(part)) {
    const moved = transfers[part];
    if (moved !== undefined) return path.join(moved, path.relative(part, held));
  }
  return undefined;
};

/** Puts an entry the guard moved for this thread back where it was, when nothing took its place. */
export const restore = Effect.fn("BrainGuardFolders.restore")(
  function* (
    input: BrainGuardRestoreInput,
    /** Tells a running watcher to leave the entry where the user put it; returns the undo. */
    keep: (entry: string) => () => void = () => () => {},
  ) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { insideVault } = yield* vaultContext();
    const records = yield* (yield* ProjectionStore.ProjectionStoreV2).getThreadRecords(
      input.threadId,
      ["turnItems"],
      { turnItemTypes: ["system_notice"] },
    );
    const recorded = records.turnItems.some(
      (item) =>
        item.type === "system_notice" &&
        item.brainGuard?.moved.some((move) => move.from === input.from && move.to === input.to),
    );
    if (!recorded || !(yield* insideVault(input.from))) {
      return yield* invalidPath(
        "Only files BrainCode moved out of this chat's Brain can be put back.",
      );
    }
    const { stateDir } = yield* ServerConfig;
    const current = (yield* fs.exists(input.to))
      ? input.to
      : transferredTo(
          path,
          yield* readTransfers(transfersFile(path, stateDir, input.threadId)),
          input.to,
        );
    if (current === undefined || !(yield* fs.exists(current)) || (yield* fs.exists(input.from))) {
      return yield* new BrainVaultError({
        message: `"${input.from}" cannot be put back: it is already there, or the moved copy is gone.`,
        code: "conflict",
      });
    }
    const undoKeep = keep(input.from);
    const restored = yield* moveToFreeName(current, input.from).pipe(
      Effect.onError(() => Effect.sync(undoKeep)),
    );
    if (restored !== input.from) keep(restored);
    return {};
  },
  Effect.mapError((cause) =>
    isBrainVaultError(cause) ? cause : ioError("Could not put the file back")(cause),
  ),
);
