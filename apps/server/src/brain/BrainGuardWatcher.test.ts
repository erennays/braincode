import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type OrchestrationV2BrainGuardNotice,
  type OrchestrationV2DomainEvent,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { BrainGuardNotices } from "@t3tools/provider-core/server/BrainGuardNotices";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../config.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import * as BrainGuardWatcher from "./BrainGuardWatcher.ts";

const { moveOutOfVault } = BrainGuardWatcher;

const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: "brain-guard-watcher-" });
  const vault = path.join(root, "Brain");
  const project = path.join(vault, "tuxfloe");
  const destination = path.join(root, "Projects", "tuxfloe");
  yield* fs.makeDirectory(project, { recursive: true });
  // The folder existed before the turn; everything written below is the turn's.
  const turnStartedAtMs = yield* Clock.currentTimeMillis;
  const write = (relative: string, text = "x") =>
    fs
      .makeDirectory(path.dirname(path.join(vault, relative)), { recursive: true })
      .pipe(Effect.andThen(fs.writeFileString(path.join(vault, relative), text)));
  const move = (relative: string, kept: ReadonlyArray<string> = []) =>
    moveOutOfVault({
      vaultRoot: vault,
      entry: path.join(vault, relative),
      threadCwd: project,
      destinationRoot: destination,
      turnStartedAtMs,
      kept: kept.map((entry) => path.join(vault, entry)),
    });
  return { fs, path, vault, project, destination, turnStartedAtMs, write, move };
});

describe("moveOutOfVault", () => {
  it.live("leaves an entry the user put back, also when its new folder comes up", () =>
    Effect.gen(function* () {
      const { fs, path, project, write, move } = yield* setup;
      yield* write("tuxfloe/src/app.py");
      yield* write("tuxfloe/src/other.py");
      assert.isNull(yield* move("tuxfloe/src", ["tuxfloe/src/app.py"]));
      assert.isNull(yield* move("tuxfloe/src/app.py", ["tuxfloe/src/app.py"]));
      const other = yield* move("tuxfloe/src/other.py", ["tuxfloe/src/app.py"]);
      assert.equal(other?.from, path.join(project, "src/other.py"));
      assert.isTrue(yield* fs.exists(path.join(project, "src/app.py")));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("moves a file the turn wrote and leaves the folder that was there", () =>
    Effect.gen(function* () {
      const { fs, path, project, destination, write, move } = yield* setup;
      yield* write("tuxfloe/app.py", "print(1)");
      assert.deepEqual(yield* move("tuxfloe/app.py"), {
        from: path.join(project, "app.py"),
        to: path.join(destination, "app.py"),
      });
      assert.equal(yield* fs.readFileString(path.join(destination, "app.py")), "print(1)");
      assert.isFalse(yield* fs.exists(path.join(project, "app.py")));
      assert.isTrue(yield* fs.exists(project));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("moves a new dependency folder as one entry", () =>
    Effect.gen(function* () {
      const { fs, path, project, destination, write, move } = yield* setup;
      yield* write("tuxfloe/node_modules/a/b.js");
      yield* write("tuxfloe/node_modules/a/README.md");
      assert.deepEqual(yield* move("tuxfloe/node_modules/a/b.js"), {
        from: path.join(project, "node_modules"),
        to: path.join(destination, "node_modules"),
      });
      assert.isTrue(yield* fs.exists(path.join(destination, "node_modules/a/b.js")));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("keeps a new folder that holds a note, moving only the code in it", () =>
    Effect.gen(function* () {
      const { fs, path, project, destination, write, move } = yield* setup;
      yield* write("tuxfloe/plan/notes.md");
      yield* write("tuxfloe/plan/draft.py");
      assert.deepEqual(yield* move("tuxfloe/plan/draft.py"), {
        from: path.join(project, "plan/draft.py"),
        to: path.join(destination, "plan/draft.py"),
      });
      assert.isTrue(yield* fs.exists(path.join(project, "plan/notes.md")));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("moves a whole new project folder when the chat runs at the vault root", () =>
    Effect.gen(function* () {
      const { fs, path, vault, destination, turnStartedAtMs, write } = yield* setup;
      yield* write("scraper/main.py");
      yield* write("scraper/lib/util.py");
      const result = yield* moveOutOfVault({
        vaultRoot: vault,
        entry: path.join(vault, "scraper/lib/util.py"),
        threadCwd: vault,
        destinationRoot: destination,
        turnStartedAtMs,
      });
      assert.deepEqual(result, {
        from: path.join(vault, "scraper"),
        to: path.join(destination, "scraper"),
      });
      assert.isTrue(yield* fs.exists(path.join(destination, "scraper/lib/util.py")));
      assert.isTrue(yield* fs.exists(vault));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("leaves notes alone", () =>
    Effect.gen(function* () {
      const { fs, path, project, write, move } = yield* setup;
      yield* write("tuxfloe/n.md");
      assert.isNull(yield* move("tuxfloe/n.md"));
      assert.isTrue(yield* fs.exists(path.join(project, "n.md")));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("numbers the name when the destination already has it", () =>
    Effect.gen(function* () {
      const { fs, path, destination, write, move } = yield* setup;
      yield* fs.makeDirectory(destination, { recursive: true });
      yield* fs.writeFileString(path.join(destination, "app.py"), "old");
      yield* write("tuxfloe/app.py", "new");
      assert.equal((yield* move("tuxfloe/app.py"))?.to, path.join(destination, "app (2).py"));
      assert.equal(yield* fs.readFileString(path.join(destination, "app.py")), "old");
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("leaves files from before the turn alone", () =>
    Effect.gen(function* () {
      const { fs, path, vault, project, destination } = yield* setup;
      yield* fs.writeFileString(path.join(project, "old.py"), "x");
      const result = yield* moveOutOfVault({
        vaultRoot: vault,
        entry: path.join(project, "old.py"),
        threadCwd: project,
        destinationRoot: destination,
        turnStartedAtMs: (yield* Clock.currentTimeMillis) + 60_000,
      });
      assert.isNull(result);
      assert.isTrue(yield* fs.exists(path.join(project, "old.py")));
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

describe("BrainGuardWatcher", () => {
  const threadId = ThreadId.make("thread-brain");
  const runA = RunId.make("run-a");
  const runB = RunId.make("run-b");

  /** A started watcher whose run events and vault events the test sends itself. */
  const startWatcher = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: "brain-guard-runs-" });
    const vault = path.join(root, "Brain");
    const code = path.join(root, "Projects");
    yield* fs.makeDirectory(vault);
    const events = yield* Queue.unbounded<OrchestrationV2DomainEvent>();
    const vaultEvents = yield* Queue.unbounded<FileSystem.WatchEvent>();
    const watching = yield* Deferred.make<void>();
    const stopped = yield* Deferred.make<void>();
    const announced = yield* Queue.unbounded<{
      readonly runId: RunId | undefined;
      readonly notice: OrchestrationV2BrainGuardNotice;
    }>();
    const thread = { id: threadId, projectId: ProjectId.make("p"), worktreePath: vault };
    const layer = BrainGuardWatcher.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.mock(Orchestrator.OrchestratorV2)({ streamDomainEvents: Stream.fromQueue(events) }),
          Layer.mock(ProjectionStore.ProjectionStoreV2)({
            findThread: () => Effect.succeed(thread as never),
          }),
          Layer.mock(ProjectStore.ProjectStoreV2)({}),
          Layer.mock(WorkspaceFolders.WorkspaceFolders)({
            forThread: () => Effect.succeed({ folders: [{ path: code }] } as never),
          }),
          ServerSettings.layerTest({ brainVaultPath: vault }),
          ServerConfig.layerTest(root, root),
          Layer.succeed(BrainGuardNotices, {
            announce: (_threadId, notice, runId) =>
              Queue.offer(announced, { runId, notice }).pipe(Effect.asVoid),
          }),
        ),
      ),
      Layer.provide(
        Layer.succeed(FileSystem.FileSystem, {
          ...fs,
          watch: () =>
            Stream.unwrap(
              Deferred.succeed(watching, undefined).pipe(Effect.as(Stream.fromQueue(vaultEvents))),
            ).pipe(Stream.ensuring(Deferred.succeed(stopped, undefined))),
        }),
      ),
    );
    const watcher = yield* Layer.build(layer).pipe(
      Effect.map((context) => Context.get(context, BrainGuardWatcher.BrainGuardWatcher)),
    );
    yield* watcher.start();
    const run = (id: RunId, status: string) =>
      Queue.offer(events, {
        type: "run.updated",
        threadId,
        payload: { id, status, startedAt: null },
      } as never);
    const write = (name: string) =>
      fs
        .writeFileString(path.join(vault, name), "x")
        .pipe(Effect.andThen(Queue.offer(vaultEvents, { _tag: "Create", path: name })));
    return { run, write, watching, stopped, announced };
  });

  it.live("keeps the active run as owner while another run queues and is cancelled", () =>
    Effect.gen(function* () {
      const { run, write, watching, announced } = yield* startWatcher;
      yield* run(runA, "running");
      yield* Deferred.await(watching);
      yield* run(runB, "queued");
      yield* run(runB, "cancelled");
      yield* write("app.py");
      const { runId, notice } = yield* Queue.take(announced);
      assert.equal(runId, runA);
      assert.lengthOf(notice.moved, 1);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.live("moves what a run wrote just before it ended, then stops watching", () =>
    Effect.gen(function* () {
      const { run, write, watching, stopped, announced } = yield* startWatcher;
      yield* run(runA, "running");
      yield* Deferred.await(watching);
      yield* write("late.py");
      yield* run(runA, "completed");
      assert.equal((yield* Queue.take(announced)).runId, runA);
      yield* Deferred.await(stopped);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
