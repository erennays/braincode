import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { ServerConfig } from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BrainGuardFolders from "./BrainGuardFolders.ts";

const projectId = ProjectId.make("project-brain");
const threadId = ThreadId.make("thread-brain");
const commandId = CommandId.make("command-brain-guard");

const withVault = <A, E>(
  body: (input: {
    readonly root: string;
    readonly vault: string;
    readonly updates: Array<ProjectService.ProjectUpdateInput>;
  }) => Effect.Effect<
    A,
    E,
    | FileSystem.FileSystem
    | Path.Path
    | ServerConfig
    | ServerSettings.ServerSettingsService
    | ProjectService.ProjectService
  >,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "brain-guard-folders-" });
    const vault = path.join(root, "Brain");
    yield* fs.makeDirectory(vault, { recursive: true });
    const updates: Array<ProjectService.ProjectUpdateInput> = [];
    return yield* body({ root, vault, updates }).pipe(
      Effect.provide(
        Layer.mergeAll(
          ServerSettings.layerTest({ brainVaultPath: vault }),
          ServerConfig.layerTest(root, root),
          Layer.mock(ProjectService.ProjectService)({
            update: (input) =>
              Effect.sync(() => {
                updates.push(input);
                return {} as never;
              }),
          }),
          Layer.succeed(HostProcess.HomeDirectory, root),
        ),
      ),
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

describe("BrainGuardFolders.chooseFolder", () => {
  it.effect("refuses a folder inside the vault", () =>
    withVault(({ vault, updates }) =>
      Effect.gen(function* () {
        const error = yield* BrainGuardFolders.chooseFolder({
          projectId,
          threadId,
          path: `${vault}/code`,
          commandId,
        }).pipe(Effect.flip);
        assert.equal(error.message, "Choose a folder outside your Brain vault.");
        assert.lengthOf(updates, 0);
      }),
    ),
  );

  it.effect("creates and tracks the folder, and moves what the guard was holding into it", () =>
    withVault(({ root, updates }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { stateDir } = yield* ServerConfig;
        const holding = path.join(stateDir, "brain-holding", threadId);
        yield* fs.makeDirectory(path.join(holding, "scraper"), { recursive: true });
        yield* fs.writeFileString(path.join(holding, "scraper/main.py"), "x");
        yield* fs.writeFileString(path.join(holding, "app.py"), "new");
        const folder = path.join(root, "Projects", "scraper-home");
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(path.join(folder, "app.py"), "old");

        const result = yield* BrainGuardFolders.chooseFolder({
          projectId,
          threadId,
          path: folder,
          commandId,
        });

        assert.equal(result.path, folder);
        assert.deepEqual(updates[0]?.trackFolders, [{ path: folder, name: "scraper-home" }]);
        assert.isTrue(yield* fs.exists(path.join(folder, "scraper/main.py")));
        assert.equal(yield* fs.readFileString(path.join(folder, "app (2).py")), "new");
        assert.isFalse(yield* fs.exists(holding));
      }),
    ),
  );

  it.effect("makes a folder that does not exist yet, with ~ for the home folder", () =>
    withVault(({ root }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const result = yield* BrainGuardFolders.chooseFolder({
          projectId,
          threadId,
          path: "~/Projects/new-thing",
          commandId,
        });
        assert.equal(result.path, path.join(root, "Projects/new-thing"));
        assert.isTrue(yield* fs.exists(result.path));
      }),
    ),
  );
});

describe("BrainGuardFolders.restore", () => {
  it.effect("puts a moved entry back, and refuses when the vault has that name again", () =>
    withVault(({ root, vault }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const moved = path.join(root, "Projects", "app.py");
        yield* fs.makeDirectory(path.dirname(moved), { recursive: true });
        yield* fs.writeFileString(moved, "x");
        const from = path.join(vault, "tuxfloe", "app.py");

        yield* BrainGuardFolders.restore({ threadId, from, to: moved });
        assert.isTrue(yield* fs.exists(from));
        assert.isFalse(yield* fs.exists(moved));

        yield* fs.writeFileString(moved, "y");
        const error = yield* BrainGuardFolders.restore({ threadId, from, to: moved }).pipe(
          Effect.flip,
        );
        assert.equal(error.code, "conflict");
        assert.equal(yield* fs.readFileString(from), "x");
      }),
    ),
  );

  it.effect("only restores into the vault", () =>
    withVault(({ root }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const moved = path.join(root, "a.py");
        yield* fs.writeFileString(moved, "x");
        const error = yield* BrainGuardFolders.restore({
          threadId,
          from: path.join(root, "elsewhere", "a.py"),
          to: moved,
        }).pipe(Effect.flip);
        assert.equal(error.code, "invalid_path");
      }),
    ),
  );
});
