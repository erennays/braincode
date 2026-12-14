import {
  BrainVaultError,
  type BrainGuardChooseFolderInput,
  type BrainGuardRestoreInput,
  type CommandId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { ServerConfig } from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import { expandVaultPath } from "./BrainVault.ts";
import { moveToFreeName } from "./BrainGuardWatcher.ts";

const isBrainVaultError = Schema.is(BrainVaultError);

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
  const inside = Effect.fn("BrainGuardFolders.insideVault")(function* (target: string) {
    const relative = path.relative(vaultReal, yield* realLocation(target));
    return !relative.startsWith("..") && !path.isAbsolute(relative);
  });
  return { expand, inside };
});

/**
 * Makes `path` the Brain thread's code folder: tracked by its project, so agents may write there,
 * and given whatever the guard was holding for the thread.
 */
export const chooseFolder = Effect.fn("BrainGuardFolders.chooseFolder")(
  function* (input: BrainGuardChooseFolderInput & { readonly commandId: CommandId }) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { expand, inside } = yield* vaultContext();
    const folder = expand(input.path);
    if (yield* inside(folder)) {
      return yield* new BrainVaultError({
        message: "Choose a folder outside your Brain vault.",
        code: "invalid_path",
      });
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
    const { stateDir } = yield* ServerConfig;
    const holding = path.join(stateDir, "brain-holding", path.basename(input.threadId));
    if (yield* fs.exists(holding)) {
      for (const name of yield* fs.readDirectory(holding)) {
        yield* moveToFreeName(path.join(holding, name), path.join(folder, name));
      }
      yield* fs.remove(holding, { recursive: true });
    }
    return { path: folder };
  },
  Effect.mapError((cause) =>
    isBrainVaultError(cause) ? cause : ioError("Could not move the held files")(cause),
  ),
);

/** Puts an entry the guard moved back where it was, when nothing has taken its place. */
export const restore = Effect.fn("BrainGuardFolders.restore")(
  function* (input: BrainGuardRestoreInput) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { inside } = yield* vaultContext();
    if (!(yield* inside(input.from))) {
      return yield* new BrainVaultError({
        message: "Only files moved out of the Brain vault can be put back.",
        code: "invalid_path",
      });
    }
    if (!(yield* fs.exists(input.to)) || (yield* fs.exists(input.from))) {
      return yield* new BrainVaultError({
        message: `"${input.from}" cannot be put back: it is already there, or the moved copy is gone.`,
        code: "conflict",
      });
    }
    yield* fs.makeDirectory(path.dirname(input.from), { recursive: true });
    yield* fs.rename(input.to, input.from);
    return {};
  },
  Effect.mapError((cause) =>
    isBrainVaultError(cause) ? cause : ioError("Could not put the file back")(cause),
  ),
);
