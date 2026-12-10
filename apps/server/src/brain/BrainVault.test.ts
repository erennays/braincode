import { assert, it } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as BrainVault from "./BrainVault.ts";

const makeTestLayer = (baseDir: string, homeDirectory: string) =>
  ServerSettings.layerTest().pipe(
    Layer.provideMerge(ServerConfig.layerTest(baseDir, baseDir)),
    Layer.provideMerge(NodeServices.layer),
    Layer.provideMerge(Layer.succeed(HostProcess.HomeDirectory, homeDirectory)),
  );

it.effect(
  "blocks protected skeleton files, hidden folders, traversal, and non-markdown files",
  () =>
    Effect.sync(() => {
      assert.isTrue(BrainVault.isProtectedBrainRelativePath(".obsidian/app.json"));
      assert.isTrue(BrainVault.isProtectedBrainRelativePath(".agents/skills/beyin/SKILL.md"));
      assert.isTrue(BrainVault.isProtectedBrainRelativePath(".git/config"));
      assert.isTrue(BrainVault.isProtectedBrainRelativePath("beyin.py"));
      assert.isTrue(BrainVault.isProtectedBrainRelativePath("AGENTS.md"));
      assert.isTrue(BrainVault.isProtectedBrainRelativePath("receipts/abc.md"));
      assert.isTrue(BrainVault.isProtectedBrainRelativePath("../outside.md"));
      assert.isTrue(BrainVault.isProtectedBrainRelativePath("Projects/script.ts"));

      assert.isFalse(BrainVault.isProtectedBrainRelativePath("300-Projects/braincode.md"));
      assert.isFalse(BrainVault.isProtectedBrainRelativePath("Projects/my-app.md"));
      assert.isFalse(BrainVault.isProtectedBrainRelativePath("Knowledge/notes.md"));
    }),
);

it.effect("checks whether a path is inside the configured Brain vault without false prefixes", () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const home = "/home/nays";

    assert.isTrue(BrainVault.isPathInsideBrainVault("~/Brain", "~/Brain", home, path));
    assert.isTrue(
      BrainVault.isPathInsideBrainVault("/home/nays/Brain/Projects", "~/Brain", home, path),
    );
    assert.isFalse(BrainVault.isPathInsideBrainVault("/home/nays/Brain2", "~/Brain", home, path));
    assert.isFalse(BrainVault.isPathInsideBrainVault("~/Projeler/app", "~/Brain", home, path));
    assert.isFalse(BrainVault.isPathInsideBrainVault("~/Brain", "", home, path));
  }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("matches project notes cleanly across legacy 300-Projects and standard Projects", () =>
  Effect.sync(() => {
    const notes = [
      { relativePath: "Knowledge/git.md" },
      { relativePath: "Projects/alpha.md" },
      { relativePath: "300-Projects/braincode.md" },
    ];
    assert.equal(BrainVault.matchProjectNotePath("BrainCode", notes), "300-Projects/braincode.md");
    assert.equal(BrainVault.matchProjectNotePath("Alpha", notes), "Projects/alpha.md");
    assert.isNull(BrainVault.matchProjectNotePath("Unknown", notes));
  }),
);

it.effect(
  "initializes starter vault idempotently, reads/writes notes, and blocks protected writes",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const rootDir = yield* fs.makeTempDirectoryScoped({ prefix: "brain-vault-test-" });
      const vaultDir = path.join(rootDir, "Brain");

      yield* Effect.gen(function* () {
        const settings = yield* ServerSettings.ServerSettingsService;

        const status = yield* BrainVault.initVault({ path: vaultDir, initGit: false });
        assert.isTrue(status.exists);
        assert.equal(status.resolvedPath, vaultDir);
        assert.equal((yield* settings.getSettings).brainVaultPath, vaultDir);

        // Re-initializing must preserve existing notes.
        yield* BrainVault.writeNote({
          relativePath: "Projects/my-app.md",
          content: "# My App\n\nInitial note.",
        });
        yield* BrainVault.initVault({ path: vaultDir, initGit: false });
        const readBack = yield* BrainVault.readNote({ relativePath: "Projects/my-app.md" });
        assert.equal(readBack.title, "My App");
        assert.include(readBack.content, "Initial note.");

        const listing = yield* BrainVault.listNotes({ projectName: "My App" });
        assert.equal(listing.matchedProjectNote, "Projects/my-app.md");
        assert.equal(listing.defaultProjectsFolder, "Projects");

        const protectedExit = yield* Effect.exit(
          BrainVault.writeNote({
            relativePath: ".obsidian/plugins.md",
            content: "bad",
          }),
        );
        assert.isTrue(Exit.isFailure(protectedExit));
      }).pipe(Effect.provide(makeTestLayer(rootDir, rootDir)));
    }).pipe(Effect.provide(NodeServices.layer)),
);

it.effect("detects git changes and reverts modified notes to the last committed snapshot", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const rootDir = yield* fs.makeTempDirectoryScoped({ prefix: "brain-vault-git-test-" });
    const vaultDir = path.join(rootDir, "Brain");

    yield* Effect.gen(function* () {
      const status = yield* BrainVault.initVault({ path: vaultDir, initGit: true });
      assert.isTrue(status.isGitRepo);

      yield* BrainVault.writeNote({
        relativePath: "Projects/demo.md",
        content: "# Demo\n\nCommitted state.\n",
      });
      yield* BrainVault.writeNote({ relativePath: "Projects/[d].md", content: "# Bracket\n" });
      yield* BrainVault.writeNote({ relativePath: "Projects/d.md", content: "# D\n" });
      yield* BrainVault.writeNote({ relativePath: "Projects/ş.md", content: "# Ş\n" });

      yield* Effect.scoped(
        spawner
          .spawn(
            ChildProcess.make("git", ["config", "user.email", "test@example.com"], {
              cwd: vaultDir,
            }),
          )
          .pipe(Effect.flatMap((child) => child.exitCode)),
      );
      yield* Effect.scoped(
        spawner
          .spawn(ChildProcess.make("git", ["config", "user.name", "Test User"], { cwd: vaultDir }))
          .pipe(Effect.flatMap((child) => child.exitCode)),
      );
      yield* Effect.scoped(
        spawner
          .spawn(ChildProcess.make("git", ["add", "."], { cwd: vaultDir }))
          .pipe(Effect.flatMap((child) => child.exitCode)),
      );
      yield* Effect.scoped(
        spawner
          .spawn(ChildProcess.make("git", ["commit", "-m", "initial"], { cwd: vaultDir }))
          .pipe(Effect.flatMap((child) => child.exitCode)),
      );

      yield* BrainVault.writeNote({
        relativePath: "Projects/demo.md",
        content: "# Demo\n\nAccidental overwrite.\n",
      });

      const dirtyList = yield* BrainVault.listNotes({});
      assert.include(dirtyList.vault.changedFiles, "Projects/demo.md");

      const reverted = yield* BrainVault.revertNote({ relativePath: "Projects/demo.md" });
      assert.isTrue(reverted.reverted);
      assert.include(reverted.content, "Committed state.");

      // Note names are literal paths: `[d]` must not glob-match `d.md`, and non-ASCII names
      // must still be reported as changed.
      yield* BrainVault.writeNote({ relativePath: "Projects/d.md", content: "# D edited\n" });
      yield* BrainVault.writeNote({ relativePath: "Projects/ş.md", content: "# Ş edited\n" });
      yield* BrainVault.revertNote({ relativePath: "Projects/[d].md" });
      const afterLiteralRevert = yield* BrainVault.readNote({ relativePath: "Projects/d.md" });
      assert.include(afterLiteralRevert.content, "D edited");
      const unicodeList = yield* BrainVault.listNotes({});
      assert.include(unicodeList.vault.changedFiles, "Projects/ş.md");

      const createExisting = yield* Effect.exit(
        BrainVault.writeNote({
          relativePath: "Projects/d.md",
          content: "# New\n",
          expectedModifiedAtMs: null,
        }),
      );
      assert.isTrue(Exit.isFailure(createExisting));
      const staleSave = yield* Effect.exit(
        BrainVault.writeNote({
          relativePath: "Projects/d.md",
          content: "# Stale\n",
          expectedModifiedAtMs: afterLiteralRevert.modifiedAtMs - 1,
        }),
      );
      assert.isTrue(Exit.isFailure(staleSave));
      assert.include(
        (yield* BrainVault.readNote({ relativePath: "Projects/d.md" })).content,
        "D edited",
      );
    }).pipe(Effect.provide(makeTestLayer(rootDir, rootDir)));
  }).pipe(Effect.provide(NodeServices.layer)),
);
