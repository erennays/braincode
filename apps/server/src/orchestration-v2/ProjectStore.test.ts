import { assert, it } from "@effect/vitest";
import { EventId, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectStore from "./ProjectStore.ts";

it.layer(ProjectStore.layer.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)))(
  "ProjectStoreV2",
  (it) => {
    it.effect("keeps pin and archive times and tracked folders across later updates", () =>
      Effect.gen(function* () {
        const projects = yield* ProjectStore.ProjectStoreV2;
        const projectId = ProjectId.make("project-organized");
        const at = "2026-03-24T00:00:00.000Z";
        const event = { aggregateKind: "project", aggregateId: projectId, occurredAt: at } as const;
        const meta = { commandId: null, causationEventId: null, correlationId: null, metadata: {} };
        const trackedFolders = [{ path: "/tmp/project-shared", name: "Shared" }];
        yield* projects.apply({
          ...event,
          ...meta,
          sequence: 1,
          eventId: EventId.make("event-organized-created"),
          type: "project.created",
          payload: {
            projectId,
            title: "Organized",
            workspaceRoot: "/tmp/project-organized",
            defaultModelSelection: null,
            scripts: [],
            createdAt: at,
            updatedAt: at,
          },
        });
        yield* projects.apply({
          ...event,
          ...meta,
          sequence: 2,
          eventId: EventId.make("event-organized-pinned"),
          type: "project.meta-updated",
          payload: { projectId, pinnedAt: at, archivedAt: at, trackedFolders, updatedAt: at },
        });
        yield* projects.apply({
          ...event,
          ...meta,
          sequence: 3,
          eventId: EventId.make("event-organized-renamed"),
          type: "project.meta-updated",
          payload: { projectId, title: "Renamed", updatedAt: at },
        });
        const project = Option.getOrNull(yield* projects.get(projectId));
        assert.strictEqual(project?.pinnedAt, at);
        assert.strictEqual(project?.archivedAt, at);
        assert.deepStrictEqual(project?.trackedFolders, trackedFolders);
      }),
    );

    it.effect(
      "finds a Windows workspace root in any letter case, preferring the exact spelling",
      () =>
        Effect.gen(function* () {
          const projects = yield* ProjectStore.ProjectStoreV2;
          const at = "2026-03-24T00:00:00.000Z";
          const create = (id: string, workspaceRoot: string, sequence: number) =>
            projects.apply({
              sequence,
              eventId: EventId.make(`event-case-${id}`),
              aggregateKind: "project",
              aggregateId: ProjectId.make(id),
              occurredAt: at,
              commandId: null,
              causationEventId: null,
              correlationId: null,
              metadata: {},
              type: "project.created",
              payload: {
                projectId: ProjectId.make(id),
                title: id,
                workspaceRoot,
                defaultModelSelection: null,
                scripts: [],
                createdAt: at,
                updatedAt: at,
              },
            });
          const owner = (workspaceRoot: string) =>
            projects
              .findActiveByWorkspaceRoot(workspaceRoot)
              .pipe(Effect.map((row) => Option.getOrNull(row)?.projectId ?? null));

          assert.strictEqual(yield* owner("C:\\Work\\Repo"), null);
          yield* create("case-drive", "C:\\Work\\Repo", 1);
          yield* create("case-unc", "\\\\server\\Share\\Repo", 2);
          yield* create("case-posix", "/tmp/Case-Repo", 3);
          assert.strictEqual(yield* owner("C:\\Work\\Repo"), "case-drive");
          assert.strictEqual(yield* owner("c:\\work\\repo"), "case-drive");
          assert.strictEqual(yield* owner("\\\\SERVER\\share\\repo"), "case-unc");
          assert.strictEqual(yield* owner("C:\\Work\\Other"), null);
          assert.strictEqual(yield* owner("/tmp/case-repo"), null);
          // Rows already stored in two spellings each keep their own exact match.
          yield* create("case-drive-lower", "c:\\work\\repo", 4);
          assert.strictEqual(yield* owner("c:\\work\\repo"), "case-drive-lower");
          assert.strictEqual(yield* owner("C:\\Work\\Repo"), "case-drive");
        }),
    );

    it.effect(
      "persists sharedWorkspace, locks custom title, and excludes shared rows on exclusive lookup",
      () =>
        Effect.gen(function* () {
          const projects = yield* ProjectStore.ProjectStoreV2;
          const at = "2026-03-24T00:00:00.000Z";
          const meta = {
            commandId: null,
            causationEventId: null,
            correlationId: null,
            metadata: {},
          };
          const sharedId = ProjectId.make("project-shared-group");
          const exclusiveId = ProjectId.make("project-exclusive");
          const convertedId = ProjectId.make("project-converted");

          yield* projects.apply({
            sequence: 1,
            eventId: EventId.make("event-shared-created"),
            aggregateKind: "project",
            aggregateId: sharedId,
            occurredAt: at,
            ...meta,
            type: "project.created",
            payload: {
              projectId: sharedId,
              title: "Diferansiyel Denklemler",
              workspaceRoot: "/tmp/brain",
              sharedWorkspace: true,
              defaultModelSelection: null,
              scripts: [],
              createdAt: at,
              updatedAt: at,
            },
          });

          const sharedRow = Option.getOrNull(yield* projects.get(sharedId));
          assert.strictEqual(sharedRow?.sharedWorkspace, true);
          assert.strictEqual(sharedRow?.hasCustomTitle, true);
          const sharedShell = Option.getOrNull(yield* projects.getShell(sharedId));
          assert.strictEqual(sharedShell?.sharedWorkspace, true);
          assert.strictEqual(sharedShell?.hasCustomTitle, true);

          // Shared row is visible to default lookup, but ignored when excludeShared is true.
          assert.strictEqual(
            Option.getOrNull(yield* projects.findActiveByWorkspaceRoot("/tmp/brain"))?.projectId,
            sharedId,
          );
          assert.isTrue(
            Option.isNone(
              yield* projects.findActiveByWorkspaceRoot("/tmp/brain", { excludeShared: true }),
            ),
          );

          // Adding an exclusive project on the same folder makes excludeShared return it.
          yield* projects.apply({
            sequence: 2,
            eventId: EventId.make("event-exclusive-created"),
            aggregateKind: "project",
            aggregateId: exclusiveId,
            occurredAt: at,
            ...meta,
            type: "project.created",
            payload: {
              projectId: exclusiveId,
              title: "Brain",
              workspaceRoot: "/tmp/brain",
              defaultModelSelection: null,
              scripts: [],
              createdAt: at,
              updatedAt: at,
            },
          });
          const exclusiveShell = Option.getOrNull(yield* projects.getShell(exclusiveId));
          assert.isUndefined(exclusiveShell?.sharedWorkspace);
          assert.strictEqual(
            Option.getOrNull(
              yield* projects.findActiveByWorkspaceRoot("/tmp/brain", { excludeShared: true }),
            )?.projectId,
            exclusiveId,
          );

          // Converting an existing project to sharedWorkspace sets hasCustomTitle too.
          yield* projects.apply({
            sequence: 3,
            eventId: EventId.make("event-converted-created"),
            aggregateKind: "project",
            aggregateId: convertedId,
            occurredAt: at,
            ...meta,
            type: "project.created",
            payload: {
              projectId: convertedId,
              title: "Notlar",
              workspaceRoot: "/tmp/notlar",
              defaultModelSelection: null,
              scripts: [],
              createdAt: at,
              updatedAt: at,
            },
          });
          assert.strictEqual(
            Option.getOrNull(yield* projects.get(convertedId))?.hasCustomTitle,
            false,
          );
          yield* projects.apply({
            sequence: 4,
            eventId: EventId.make("event-converted-updated"),
            aggregateKind: "project",
            aggregateId: convertedId,
            occurredAt: at,
            ...meta,
            type: "project.meta-updated",
            payload: {
              projectId: convertedId,
              workspaceRoot: "/tmp/brain",
              sharedWorkspace: true,
              updatedAt: at,
            },
          });
          const converted = Option.getOrNull(yield* projects.get(convertedId));
          assert.strictEqual(converted?.sharedWorkspace, true);
          assert.strictEqual(converted?.hasCustomTitle, true);
          assert.strictEqual(converted?.workspaceRoot, "/tmp/brain");
        }),
    );
  },
);
