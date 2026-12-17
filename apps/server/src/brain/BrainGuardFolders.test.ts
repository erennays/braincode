import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { CommandId, ProjectId, ThreadId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { ServerConfig } from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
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
    /** Moves the thread's Brain guard notices record. */
    readonly moves: Array<{ from: string; to: string }>;
  }) => Effect.Effect<
    A,
    E,
    | FileSystem.FileSystem
    | Path.Path
    | ServerConfig
    | ServerSettings.ServerSettingsService
    | ProjectService.ProjectService
    | ProjectionStore.ProjectionStoreV2
  >,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "brain-guard-folders-" });
    const vault = path.join(root, "Brain");
    yield* fs.makeDirectory(vault, { recursive: true });
    const updates: Array<ProjectService.ProjectUpdateInput> = [];
    const moves: Array<{ from: string; to: string }> = [];
    const thread = { id: threadId, projectId };
    return yield* body({ root, vault, updates, moves }).pipe(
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
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            findThread: (id) => Effect.succeed(id === threadId ? (thread as never) : null),
            getThreadRecords: () =>
              Effect.succeed({
                thread,
                turnItems: [
                  {
                    type: "system_notice",
                    brainGuard: { vaultRoot: vault, codeFolder: null, reason: "", moved: moves },
                  },
                ],
              } as never),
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
        const holding = BrainGuardFolders.holdingFolder(path, stateDir, threadId);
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
        assert.lengthOf(yield* fs.readDirectory(holding), 0);
      }),
    ),
  );

  it.effect(
    "refuses a thread it does not know, a thread of another project, and its own data",
    () =>
      withVault(({ root, updates }) =>
        Effect.gen(function* () {
          const folder = `${root}/Projects/x`;
          const unknown = yield* BrainGuardFolders.chooseFolder({
            projectId,
            threadId: ThreadId.make(".."),
            path: folder,
            commandId,
          }).pipe(Effect.flip);
          assert.equal(unknown.code, "invalid_path");
          const otherProject = yield* BrainGuardFolders.chooseFolder({
            projectId: ProjectId.make("project-other"),
            threadId,
            path: folder,
            commandId,
          }).pipe(Effect.flip);
          assert.equal(otherProject.code, "invalid_path");
          const { stateDir } = yield* ServerConfig;
          const ownData = yield* BrainGuardFolders.chooseFolder({
            projectId,
            threadId,
            path: `${stateDir}/brain-holding`,
            commandId,
          }).pipe(Effect.flip);
          assert.equal(ownData.code, "invalid_path");
          assert.lengthOf(updates, 0);
        }),
      ),
  );

  it.effect("refuses BrainCode's own data behind a symlink", () =>
    withVault(({ root, updates }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { stateDir } = yield* ServerConfig;
        yield* fs.makeDirectory(stateDir, { recursive: true });
        const link = path.join(root, "state-link");
        yield* fs.symlink(stateDir, link);
        const error = yield* BrainGuardFolders.chooseFolder({
          projectId,
          threadId,
          path: path.join(link, "code"),
          commandId,
        }).pipe(Effect.flip);
        assert.equal(error.code, "invalid_path");
        assert.lengthOf(updates, 0);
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
    withVault(({ root, vault, moves }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const moved = path.join(root, "Projects", "app.py");
        yield* fs.makeDirectory(path.dirname(moved), { recursive: true });
        yield* fs.writeFileString(moved, "x");
        const from = path.join(vault, "tuxfloe", "app.py");
        moves.push({ from, to: moved });

        const kept = new Set<string>();
        let undone = 0;
        const keep = (entry: string) => {
          kept.add(entry);
          return () => {
            undone++;
            kept.delete(entry);
          };
        };
        // A folder link to nowhere passes the checks, then makes the move itself fail.
        yield* fs.symlink(path.join(vault, "missing"), path.dirname(from));
        yield* BrainGuardFolders.restore({ threadId, from, to: moved }, keep).pipe(Effect.flip);
        assert.equal(undone, 1);
        assert.equal(kept.size, 0);
        yield* fs.remove(path.dirname(from));

        yield* BrainGuardFolders.restore({ threadId, from, to: moved }, keep);
        assert.deepEqual([...kept], [from]);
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

  it.effect("only restores a move the guard recorded for that thread", () =>
    withVault(({ root, vault, moves }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const moved = path.join(root, "a.py");
        yield* fs.writeFileString(moved, "x");
        const outsideFrom = path.join(root, "elsewhere", "a.py");
        moves.push({ from: outsideFrom, to: moved });
        const outside = yield* BrainGuardFolders.restore({
          threadId,
          from: outsideFrom,
          to: moved,
        }).pipe(Effect.flip);
        assert.equal(outside.code, "invalid_path");
        const unrecorded = yield* BrainGuardFolders.restore({
          threadId,
          from: path.join(vault, "a.py"),
          to: moved,
        }).pipe(Effect.flip);
        assert.equal(unrecorded.code, "invalid_path");
        assert.isTrue(yield* fs.exists(moved));
      }),
    ),
  );

  it.effect("finds a held entry after it went to the chosen folder", () =>
    withVault(({ root, vault, moves }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { stateDir } = yield* ServerConfig;
        const held = path.join(BrainGuardFolders.holdingFolder(path, stateDir, threadId), "app.py");
        yield* fs.makeDirectory(path.dirname(held), { recursive: true });
        yield* fs.writeFileString(held, "new");
        const folder = path.join(root, "Projects", "chosen");
        yield* fs.makeDirectory(folder, { recursive: true });
        yield* fs.writeFileString(path.join(folder, "app.py"), "old");
        const from = path.join(vault, "app.py");
        moves.push({ from, to: held });
        yield* BrainGuardFolders.chooseFolder({ projectId, threadId, path: folder, commandId });

        yield* BrainGuardFolders.restore({ threadId, from, to: held });
        assert.equal(yield* fs.readFileString(from), "new");
        assert.equal(yield* fs.readFileString(path.join(folder, "app.py")), "old");
      }),
    ),
  );

  it.effect("finds a held file after its whole folder went to the chosen one", () =>
    withVault(({ root, vault, moves }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const { stateDir } = yield* ServerConfig;
        const held = path.join(
          BrainGuardFolders.holdingFolder(path, stateDir, threadId),
          "src/app.py",
        );
        yield* fs.makeDirectory(path.dirname(held), { recursive: true });
        yield* fs.writeFileString(held, "new");
        const from = path.join(vault, "src/app.py");
        moves.push({ from, to: held });
        const folder = path.join(root, "Projects", "chosen");
        yield* BrainGuardFolders.chooseFolder({ projectId, threadId, path: folder, commandId });

        yield* BrainGuardFolders.restore({ threadId, from, to: held });
        assert.equal(yield* fs.readFileString(from), "new");
      }),
    ),
  );
});
