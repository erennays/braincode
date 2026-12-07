import { assert, describe, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  type OrchestrationV2ServerCommand,
  type OrchestrationV2ThreadShell,
  type Project,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as ManagedProjectFolders from "./ManagedProjectFolders.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ThreadWorkspaceService from "./ThreadWorkspaceService.ts";

const makeProject = (input: {
  readonly id: ProjectId;
  readonly title: string;
  readonly workspaceRoot: string;
  readonly sharedWorkspace?: boolean;
}): Project => ({
  id: input.id,
  title: input.title,
  workspaceRoot: input.workspaceRoot,
  ...(input.sharedWorkspace ? { sharedWorkspace: true } : {}),
  repositoryIdentity: null,
  faviconPath: null,
  defaultModelSelection: null,
  defaultThreadEnvMode: null,
  autoPull: false,
  projectIcon: null,
  scripts: [],
  trackedFolders: [],
  pinnedAt: null,
  archivedAt: null,
  createdAt: "2026-06-01T00:00:00.000Z",
  updatedAt: "2026-06-01T00:00:00.000Z",
  deletedAt: null,
});

const makeThread = (input: {
  readonly id: ThreadId;
  readonly projectId: ProjectId;
  readonly worktreePath: string | null;
}): OrchestrationV2ThreadShell =>
  ({
    id: input.id,
    projectId: input.projectId,
    title: "Test Thread",
    worktreePath: input.worktreePath,
    branch: null,
    deletedAt: null,
    archivedAt: null,
    lineage: { relationshipToParent: "root" },
    handoff: null,
  }) as unknown as OrchestrationV2ThreadShell;

const makeHarness = (input: {
  readonly projects: ReadonlyArray<Project>;
  readonly thread: OrchestrationV2ThreadShell;
}) => {
  const dispatched: Array<OrchestrationV2ServerCommand> = [];
  const movedTasks: Array<{
    readonly threadIds: ReadonlyArray<ThreadId>;
    readonly projectId: ProjectId;
  }> = [];
  const projectsById = new Map(input.projects.map((project) => [project.id, project]));

  const layer = ThreadWorkspaceService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          namedProjectsRoot: "/tmp/projects",
          isScratchProject: () => Effect.succeed(false),
        }),
        Layer.mock(ProjectService.ProjectService)({
          getById: (projectId) =>
            Effect.succeed(Option.fromUndefinedOr(projectsById.get(projectId))),
        }),
        Layer.mock(ThreadManagementService.ThreadManagementService)({
          getThreadShell: (threadId) =>
            Effect.succeed(threadId === input.thread.id ? input.thread : null),
          getThreadRecords: () => Effect.succeed({} as any),
          getWorkspaceMoveBlocker: () => Effect.succeed(null),
          dispatch: (command) =>
            Effect.sync(() => {
              dispatched.push(command as OrchestrationV2ServerCommand);
              return {} as any;
            }),
        }),
        Layer.mock(ScheduledTaskService.ScheduledTaskService)({
          moveThreadTasks: (args) =>
            Effect.sync(() => {
              movedTasks.push(args);
            }),
        }),
        NodeServices.layer,
        NodeCrypto.layer,
      ),
    ),
  );

  return { layer, dispatched, movedTasks };
};

describe("ThreadWorkspaceService.moveWorkspace folderMode", () => {
  it.effect("switches working folder by default and for folderMode='switch'", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const sourceDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-tws-src-" });
      const targetDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-tws-dst-" });
      const sourceId = ProjectId.make("project:src");
      const targetId = ProjectId.make("project:dst");
      const threadId = ThreadId.make("thread:switch");

      for (const folderMode of [undefined, "switch"] as const) {
        const { layer, dispatched, movedTasks } = makeHarness({
          projects: [
            makeProject({ id: sourceId, title: "Source", workspaceRoot: sourceDir }),
            makeProject({ id: targetId, title: "Target", workspaceRoot: targetDir }),
          ],
          thread: makeThread({ id: threadId, projectId: sourceId, worktreePath: null }),
        });

        const result = yield* Effect.gen(function* () {
          const service = yield* ThreadWorkspaceService.ThreadWorkspaceService;
          return yield* service.moveWorkspace({
            threadId,
            target: {
              type: "project",
              projectId: targetId,
              ...(folderMode === undefined ? {} : { folderMode }),
            },
          });
        }).pipe(Effect.provide(layer));

        assert.deepStrictEqual(result, { projectId: targetId, cwd: targetDir });
        assert.strictEqual(dispatched.length, 1);
        assert.deepInclude(dispatched[0], {
          type: "thread.workspace.move",
          threadId,
          projectId: targetId,
          worktreePath: null,
        });
        assert.deepStrictEqual(movedTasks, [{ threadIds: [threadId], projectId: targetId }]);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "preserves the current working folder as worktreePath when folderMode='keep-folder' crosses folders",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const sourceDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-tws-keep-src-" });
        const targetDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-tws-keep-dst-" });
        const realSourceDir = yield* fs.realPath(sourceDir);
        const sourceId = ProjectId.make("project:keep-src");
        const targetId = ProjectId.make("project:keep-dst");
        const threadId = ThreadId.make("thread:keep-folder");

        const { layer, dispatched } = makeHarness({
          projects: [
            makeProject({ id: sourceId, title: "Source", workspaceRoot: sourceDir }),
            makeProject({
              id: targetId,
              title: "Brain Group",
              workspaceRoot: targetDir,
              sharedWorkspace: true,
            }),
          ],
          thread: makeThread({ id: threadId, projectId: sourceId, worktreePath: null }),
        });

        const result = yield* Effect.gen(function* () {
          const service = yield* ThreadWorkspaceService.ThreadWorkspaceService;
          return yield* service.moveWorkspace({
            threadId,
            target: { type: "project", projectId: targetId, folderMode: "keep-folder" },
          });
        }).pipe(Effect.provide(layer));

        assert.deepStrictEqual(result, { projectId: targetId, cwd: realSourceDir });
        assert.strictEqual(dispatched.length, 1);
        assert.deepInclude(dispatched[0], {
          type: "thread.workspace.move",
          threadId,
          projectId: targetId,
          worktreePath: realSourceDir,
        });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "preserves an existing thread worktreePath when folderMode='keep-folder' moves between projects",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const sourceDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-tws-wt-src-" });
        const worktreeDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-tws-wt-cur-" });
        const targetDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-tws-wt-dst-" });
        const realWorktreeDir = yield* fs.realPath(worktreeDir);
        const sourceId = ProjectId.make("project:wt-src");
        const targetId = ProjectId.make("project:wt-dst");
        const threadId = ThreadId.make("thread:wt-keep");

        const { layer, dispatched } = makeHarness({
          projects: [
            makeProject({ id: sourceId, title: "Source", workspaceRoot: sourceDir }),
            makeProject({ id: targetId, title: "Target", workspaceRoot: targetDir }),
          ],
          thread: makeThread({ id: threadId, projectId: sourceId, worktreePath: worktreeDir }),
        });

        const result = yield* Effect.gen(function* () {
          const service = yield* ThreadWorkspaceService.ThreadWorkspaceService;
          return yield* service.moveWorkspace({
            threadId,
            target: { type: "project", projectId: targetId, folderMode: "keep-folder" },
          });
        }).pipe(Effect.provide(layer));

        assert.deepStrictEqual(result, { projectId: targetId, cwd: realWorktreeDir });
        assert.deepInclude(dispatched[0], {
          type: "thread.workspace.move",
          projectId: targetId,
          worktreePath: realWorktreeDir,
        });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "clears worktreePath to null when folderMode='keep-folder' targets another group sharing the same folder",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const brainDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-tws-brain-" });
        const groupAId = ProjectId.make("project:brain-a");
        const groupBId = ProjectId.make("project:brain-b");
        const threadId = ThreadId.make("thread:brain-move");

        const { layer, dispatched } = makeHarness({
          projects: [
            makeProject({
              id: groupAId,
              title: "Diferansiyel",
              workspaceRoot: brainDir,
              sharedWorkspace: true,
            }),
            makeProject({
              id: groupBId,
              title: "Mantik",
              workspaceRoot: brainDir,
              sharedWorkspace: true,
            }),
          ],
          thread: makeThread({ id: threadId, projectId: groupAId, worktreePath: null }),
        });

        const result = yield* Effect.gen(function* () {
          const service = yield* ThreadWorkspaceService.ThreadWorkspaceService;
          return yield* service.moveWorkspace({
            threadId,
            target: { type: "project", projectId: groupBId, folderMode: "keep-folder" },
          });
        }).pipe(Effect.provide(layer));

        assert.deepStrictEqual(result, { projectId: groupBId, cwd: brainDir });
        assert.deepInclude(dispatched[0], {
          type: "thread.workspace.move",
          projectId: groupBId,
          worktreePath: null,
        });
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  it.effect(
    "returns a clear ThreadWorkspaceError when folderMode='keep-folder' cannot access the current folder",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const tempParent = yield* fs.makeTempDirectoryScoped({ prefix: "t3-tws-missing-" });
        const missingDir = path.join(tempParent, "does-not-exist");
        const targetDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-tws-missing-dst-" });
        const sourceId = ProjectId.make("project:missing-src");
        const targetId = ProjectId.make("project:missing-dst");
        const threadId = ThreadId.make("thread:missing-keep");

        const { layer, dispatched } = makeHarness({
          projects: [
            makeProject({ id: sourceId, title: "Missing", workspaceRoot: missingDir }),
            makeProject({ id: targetId, title: "Target", workspaceRoot: targetDir }),
          ],
          thread: makeThread({ id: threadId, projectId: sourceId, worktreePath: null }),
        });

        const error = yield* Effect.gen(function* () {
          const service = yield* ThreadWorkspaceService.ThreadWorkspaceService;
          return yield* service
            .moveWorkspace({
              threadId,
              target: { type: "project", projectId: targetId, folderMode: "keep-folder" },
            })
            .pipe(Effect.flip);
        }).pipe(Effect.provide(layer));

        assert.strictEqual(error._tag, "ThreadWorkspaceError");
        assert.include(error.message, missingDir);
        assert.strictEqual(dispatched.length, 0);
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
