import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { moveOutOfVault } from "./BrainGuardWatcher.ts";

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
  const move = (relative: string) =>
    moveOutOfVault({
      vaultRoot: vault,
      entry: path.join(vault, relative),
      threadCwd: project,
      destinationRoot: destination,
      turnStartedAtMs,
    });
  return { fs, path, vault, project, destination, turnStartedAtMs, write, move };
});

describe("moveOutOfVault", () => {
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
