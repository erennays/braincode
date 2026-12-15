import type { OrchestrationV2AppThread, RunId, ThreadId } from "@t3tools/contracts";
import { BrainGuardNotices } from "@t3tools/provider-core/server/BrainGuardNotices";
import { isProtectedPath, leavesFolder, type BrainGuardScope } from "@t3tools/shared/brainGuard";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as WorkspaceFolders from "../workspace/WorkspaceFolders.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { resolveThreadBrainGuard } from "../orchestration-v2/RuntimePolicy.ts";
import { isTerminalRunStatus } from "../orchestration-v2/ThreadManagementService.ts";
import { forkParked } from "../serverActivation.ts";

/** Folders a tool fills by itself; one holds no notes even when it ships READMEs. */
const GENERATED_DIRS = new Set([
  "node_modules",
  ".venv",
  "venv",
  "__pycache__",
  "target",
  "dist",
  "build",
  ".next",
  ".gradle",
]);

// File times come from the kernel's coarse clock, which trails the process clock by a few ms.
const CLOCK_SLACK_MS = 1000;

export interface MoveOutOfVaultInput {
  readonly vaultRoot: string;
  readonly entry: string;
  readonly threadCwd: string;
  readonly destinationRoot: string;
  readonly turnStartedAtMs: number;
  /** Entries the user put back; they and the folders holding them stay. */
  readonly kept?: Iterable<string>;
}

/** Where the guard keeps a thread's files until the user chooses its code folder. */
export const holdingFolder = (path: Path.Path, stateDir: string, threadId: string) =>
  path.join(stateDir, "brain-holding", encodeURIComponent(threadId).replaceAll(".", "%2E"));

/** Moves `target` to `wanted`, or to `name (2).ext`, `(3)`… when that name is taken. */
export const moveToFreeName = Effect.fn("BrainGuardWatcher.moveToFreeName")(function* (
  target: string,
  wanted: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const isFile = (yield* fs.stat(target)).type !== "Directory";
  const extension = isFile ? path.extname(wanted) : "";
  const stem = wanted.slice(0, wanted.length - extension.length);
  let destination = wanted;
  for (let copy = 2; yield* fs.exists(destination); copy++) {
    destination = `${stem} (${copy})${extension}`;
  }
  yield* fs.makeDirectory(path.dirname(destination), { recursive: true });
  // Another disk refuses a rename, so the entry is copied and then removed.
  yield* fs
    .rename(target, destination)
    .pipe(
      Effect.catch(() =>
        fs.copy(target, destination).pipe(Effect.andThen(fs.remove(target, { recursive: true }))),
      ),
    );
  return destination;
});

/**
 * Moves what the turn left at `entry` out of the vault: the highest new folder that holds no note
 * (a generated folder whole), or else the file itself. Notes and older entries stay.
 */
export const moveOutOfVault = Effect.fn("BrainGuardWatcher.moveOutOfVault")(function* (
  input: MoveOutOfVaultInput,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const vault = path.resolve(input.vaultRoot);
  const entry = path.resolve(input.entry);
  if (!isProtectedPath(vault, entry) || !(yield* fs.exists(entry))) return null;
  const isNew = (target: string) =>
    fs.stat(target).pipe(
      Effect.map((info) => {
        const born = Option.getOrUndefined(info.birthtime)?.getTime();
        const changed =
          born !== undefined && born > 0 ? born : Option.getOrUndefined(info.mtime)?.getTime();
        return changed !== undefined && changed >= input.turnStartedAtMs - CLOCK_SLACK_MS;
      }),
      Effect.orElseSucceed(() => false),
    );
  const holdsNote = (directory: string) =>
    fs.readDirectory(directory, { recursive: true }).pipe(
      Effect.map((names) =>
        names.some((name) => !isProtectedPath(vault, path.join(directory, name))),
      ),
      Effect.orElseSucceed(() => true),
    );
  if (!(yield* isNew(entry))) return null;

  // The folder the chat runs in, and every folder above it, stay where they are.
  const threadCwd = path.resolve(input.threadCwd);
  const kept = [...(input.kept ?? [])];
  const mustStay = (folder: string) =>
    [threadCwd, ...kept].some((held) => held === folder || held.startsWith(`${folder}${path.sep}`));
  if (mustStay(entry) || kept.some((held) => entry.startsWith(`${held}${path.sep}`))) return null;
  const ancestors: Array<string> = [];
  for (
    let parent = path.dirname(entry);
    parent.startsWith(`${vault}${path.sep}`) && !mustStay(parent);
    parent = path.dirname(parent)
  ) {
    ancestors.push(parent);
  }
  let target = entry;
  const generated = [entry, ...ancestors].findLast((candidate) =>
    GENERATED_DIRS.has(path.basename(candidate)),
  );
  if (generated !== undefined && isProtectedPath(vault, generated) && (yield* isNew(generated))) {
    target = generated;
  } else {
    if ((yield* fs.stat(entry)).type === "Directory" && (yield* holdsNote(entry))) return null;
    for (const parent of ancestors) {
      if (!isProtectedPath(vault, parent) || !(yield* isNew(parent))) break;
      if (yield* holdsNote(parent)) break;
      target = parent;
    }
  }

  const fromCwd = path.relative(threadCwd, target);
  const relative = leavesFolder(fromCwd) ? path.relative(vault, target) : fromCwd;
  const destination = yield* moveToFreeName(target, path.join(input.destinationRoot, relative));
  return { from: target, to: destination };
});

interface WatchedThread {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly scope: BrainGuardScope;
  readonly cwd: string;
  readonly turnStartedAtMs: number;
}

export class BrainGuardWatcher extends Context.Service<
  BrainGuardWatcher,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    /** Leaves `entry` in the vault: the user put it back on purpose. Returns the undo. */
    readonly exempt: (entry: string) => () => void;
  }
>()("t3/brain/BrainGuardWatcher") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* ServerConfig;
  const notices = yield* Effect.serviceOption(BrainGuardNotices);
  const services = yield* Effect.context<
    | FileSystem.FileSystem
    | Path.Path
    | ProjectStore.ProjectStoreV2
    | WorkspaceFolders.WorkspaceFolders
    | ServerSettings.ServerSettingsService
  >();
  const threads = new Map<ThreadId, WatchedThread>();
  const exempted = new Set<string>();
  /** Vault entries seen but not swept yet; a run keeps its watcher until they are. */
  const pending = new Map<string, number>();
  const addPending = (vaultRoot: string, count: number) =>
    Effect.sync(() => {
      pending.set(vaultRoot, (pending.get(vaultRoot) ?? 0) + count);
    });

  const ownerOf = (entry: string, vaultRoot: string) => {
    const candidates = [...threads.values()].filter(
      (thread) => thread.scope.vaultRoot === vaultRoot,
    );
    return (
      candidates
        .filter((thread) => entry.startsWith(`${thread.cwd}${path.sep}`))
        .toSorted((a, b) => b.cwd.length - a.cwd.length)[0] ?? candidates[0]
    );
  };

  // The user can choose the code folder mid-turn; later files go there, not to holding.
  const withCurrentCodeFolder = Effect.fn("BrainGuardWatcher.withCurrentCodeFolder")(function* (
    owner: WatchedThread | undefined,
  ) {
    if (owner === undefined || owner.scope.codeFolder !== null) return owner;
    const thread = yield* projections
      .findThread(owner.threadId)
      .pipe(Effect.orElseSucceed(() => null));
    const resolved = thread === null ? undefined : yield* resolveThreadBrainGuard(thread);
    if (resolved?.scope.codeFolder == null || threads.get(owner.threadId) !== owner) return owner;
    const updated = { ...owner, scope: resolved.scope };
    threads.set(owner.threadId, updated);
    return updated;
  });

  const sweep = Effect.fn("BrainGuardWatcher.sweep")(function* (
    vaultRoot: string,
    entries: ReadonlyArray<string>,
  ) {
    const moved = new Map<WatchedThread, Array<{ from: string; to: string }>>();
    for (const entry of new Set(entries)) {
      const owner = yield* withCurrentCodeFolder(ownerOf(entry, vaultRoot));
      if (owner === undefined) continue;
      const result = yield* moveOutOfVault({
        vaultRoot,
        entry,
        threadCwd: owner.cwd,
        destinationRoot: owner.scope.codeFolder ?? holdingFolder(path, stateDir, owner.threadId),
        turnStartedAtMs: owner.turnStartedAtMs,
        kept: exempted,
      }).pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Brain guard could not move a file out of the vault.", {
            entry,
            cause,
          }).pipe(Effect.as(null)),
        ),
      );
      if (result !== null) moved.set(owner, [...(moved.get(owner) ?? []), result]);
    }
    yield* Effect.forEach(
      moved,
      ([owner, entriesMoved]) =>
        Option.match(notices, {
          onNone: () => Effect.void,
          onSome: (service) =>
            service.announce(
              owner.threadId,
              { ...owner.scope, reason: "files left in the vault", moved: entriesMoved },
              owner.runId,
            ),
        }),
      { discard: true },
    );
  }, Effect.provide(services));

  const watchVault = (vaultRoot: string) =>
    fs.watch(vaultRoot, { recursive: true }).pipe(
      Stream.filter((event) => event._tag !== "Remove"),
      Stream.map((event) => path.resolve(vaultRoot, event.path)),
      Stream.tap(() => addPending(vaultRoot, 1)),
      // An install writes thousands of files; one sweep takes the burst after it settles.
      Stream.groupedWithin(10_000, "300 millis"),
      Stream.runForEach((entries) =>
        sweep(vaultRoot, entries).pipe(Effect.ensuring(addPending(vaultRoot, -entries.length))),
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning("Brain guard stopped watching the vault.", { vaultRoot, cause }),
      ),
      Effect.ensuring(Effect.sync(() => pending.delete(vaultRoot))),
    );

  const start = Effect.fn("BrainGuardWatcher.start")(function* () {
    const watchers = yield* FiberMap.make<string>();
    const releases = yield* FiberMap.make<ThreadId>();
    const release = Effect.fn("BrainGuardWatcher.release")(function* (
      threadId: ThreadId,
      runId: RunId,
    ) {
      const owned = threads.get(threadId);
      if (owned === undefined) return;
      // Files written just before the run ended may still be on their way to a sweep.
      yield* Effect.sleep("1 second");
      while ((pending.get(owned.scope.vaultRoot) ?? 0) > 0) yield* Effect.sleep("1 second");
      const thread = threads.get(threadId);
      if (thread === undefined || thread.runId !== runId) return;
      threads.delete(threadId);
      const vaultRoot = thread.scope.vaultRoot;
      if (![...threads.values()].some((other) => other.scope.vaultRoot === vaultRoot)) {
        exempted.clear();
        yield* FiberMap.remove(watchers, vaultRoot);
      }
    });
    const watch = Effect.fn("BrainGuardWatcher.watch")(function* (
      thread: OrchestrationV2AppThread,
      runId: RunId,
      startedAtMs: number,
    ) {
      const resolved = yield* resolveThreadBrainGuard(thread);
      if (resolved === undefined) return;
      const { scope, cwd } = resolved;
      yield* FiberMap.remove(releases, thread.id);
      const previous = threads.get(thread.id);
      threads.set(thread.id, {
        threadId: thread.id,
        runId,
        scope,
        cwd,
        // Files of the run before may still wait for a sweep; they must not pass as old ones.
        turnStartedAtMs:
          previous !== undefined && (pending.get(previous.scope.vaultRoot) ?? 0) > 0
            ? Math.min(previous.turnStartedAtMs, startedAtMs)
            : startedAtMs,
      });
      yield* FiberMap.run(watchers, scope.vaultRoot, { onlyIfMissing: true })(
        watchVault(scope.vaultRoot),
      );
    }, Effect.provide(services));
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, (event) => {
        if (event.type !== "run.created" && event.type !== "run.updated") return Effect.void;
        const runId = event.payload.id;
        if (isTerminalRunStatus(event.payload.status)) {
          return threads.get(event.threadId)?.runId === runId
            ? FiberMap.run(
                releases,
                event.threadId,
              )(release(event.threadId, runId)).pipe(Effect.asVoid)
            : Effect.void;
        }
        // A queued run writes nothing yet and must not take over from the active one.
        if (event.payload.status === "preparing" || event.payload.status === "queued") {
          return Effect.void;
        }
        if (threads.get(event.threadId)?.runId === runId) return Effect.void;
        const { startedAt } = event.payload;
        return Effect.all([
          projections.findThread(event.threadId),
          startedAt === null
            ? Clock.currentTimeMillis
            : Effect.succeed(DateTime.toEpochMillis(startedAt)),
        ]).pipe(
          Effect.flatMap(([thread, startedAtMs]) =>
            thread === null ? Effect.void : watch(thread, runId, startedAtMs),
          ),
          Effect.catchCause((cause) =>
            Effect.logWarning("Brain guard could not read the thread.", { cause }),
          ),
        );
      }),
    );
  });

  return BrainGuardWatcher.of({
    start,
    exempt: (entry) => {
      const kept = path.resolve(entry);
      exempted.add(kept);
      return () => void exempted.delete(kept);
    },
  });
});

export const layer = Layer.effect(BrainGuardWatcher, make);
