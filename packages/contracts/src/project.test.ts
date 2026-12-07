import { assert, it as effectIt } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  ApplicationProjectCreatedPayload,
  ApplicationProjectMetaUpdatedPayload,
} from "./applicationEvent.ts";
import { OrchestrationProjectShell } from "./orchestrationProject.ts";
import {
  Project,
  ProjectCreatePayload,
  ProjectFaviconPath,
  ProjectUpdatePayload,
  ReceivedProjectIcon,
} from "./project.ts";
import { ThreadWorkspaceDestination } from "./rpc.ts";

const decodeFaviconPath = Schema.decodeUnknownEffect(ProjectFaviconPath);

effectIt.effect("project favicon paths accept only supported image files", () =>
  Effect.gen(function* () {
    assert.strictEqual(yield* decodeFaviconPath("brand/icon.svg"), "brand/icon.svg");
    assert.strictEqual(
      yield* decodeFaviconPath("Resources/AppIcon.icns"),
      "Resources/AppIcon.icns",
    );
    assert.strictEqual((yield* Effect.exit(decodeFaviconPath(".env")))._tag, "Failure");
  }),
);
const decodeReceivedIcon = Schema.decodeUnknownEffect(ReceivedProjectIcon);
const decodeProjectShell = Schema.decodeUnknownEffect(OrchestrationProjectShell);

effectIt.effect("an icon kind from a newer server shows the default icon", () =>
  Effect.gen(function* () {
    assert.isNull(yield* decodeReceivedIcon({ kind: "image", url: "https://example.com/a.png" }));
    const shell = yield* decodeProjectShell({
      id: "project-1",
      title: "Project",
      workspaceRoot: "/tmp/project",
      defaultModelSelection: null,
      scripts: [],
      projectIcon: { kind: "image", url: "https://example.com/a.png" },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    assert.isNull(shell.projectIcon);
    const broken = yield* Effect.exit(decodeReceivedIcon({ kind: "emoji" }));
    assert.strictEqual(broken._tag, "Failure");
  }),
);

const decodeProject = Schema.decodeUnknownEffect(Project);
const decodeProjectCreate = Schema.decodeUnknownEffect(ProjectCreatePayload);
const decodeProjectUpdate = Schema.decodeUnknownEffect(ProjectUpdatePayload);
const decodeProjectCreatedEventPayload = Schema.decodeUnknownEffect(
  ApplicationProjectCreatedPayload,
);
const decodeProjectMetaUpdatedEventPayload = Schema.decodeUnknownEffect(
  ApplicationProjectMetaUpdatedPayload,
);
const decodeThreadWorkspaceDestination = Schema.decodeUnknownEffect(ThreadWorkspaceDestination);

effectIt.effect("sharedWorkspace is optional and preserved across project and event schemas", () =>
  Effect.gen(function* () {
    const baseProject = {
      id: "project-1",
      title: "Diferansiyel",
      workspaceRoot: "/home/nays/Brain",
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      deletedAt: null,
    };

    const legacyProject = yield* decodeProject(baseProject);
    assert.isUndefined(legacyProject.sharedWorkspace);

    const sharedProject = yield* decodeProject({ ...baseProject, sharedWorkspace: true });
    assert.strictEqual(sharedProject.sharedWorkspace, true);

    const createPayload = yield* decodeProjectCreate({
      title: "Diferansiyel",
      workspaceRoot: "/home/nays/Brain",
      sharedWorkspace: true,
    });
    assert.strictEqual(createPayload.sharedWorkspace, true);

    const legacyCreatePayload = yield* decodeProjectCreate({
      title: "Brain",
      workspaceRoot: "/home/nays/Brain",
    });
    assert.isUndefined(legacyCreatePayload.sharedWorkspace);

    const updatePayload = yield* decodeProjectUpdate({ sharedWorkspace: false });
    assert.strictEqual(updatePayload.sharedWorkspace, false);

    const shell = yield* decodeProjectShell({
      id: "project-1",
      title: "Diferansiyel",
      workspaceRoot: "/home/nays/Brain",
      sharedWorkspace: true,
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    assert.strictEqual(shell.sharedWorkspace, true);

    const createdEventPayload = yield* decodeProjectCreatedEventPayload({
      projectId: "project-1",
      title: "Diferansiyel",
      workspaceRoot: "/home/nays/Brain",
      sharedWorkspace: true,
      defaultModelSelection: null,
      scripts: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    assert.strictEqual(createdEventPayload.sharedWorkspace, true);

    const updatedEventPayload = yield* decodeProjectMetaUpdatedEventPayload({
      projectId: "project-1",
      sharedWorkspace: true,
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    assert.strictEqual(updatedEventPayload.sharedWorkspace, true);
  }),
);

effectIt.effect("ThreadWorkspaceDestination project target accepts optional folderMode", () =>
  Effect.gen(function* () {
    const omitted = yield* decodeThreadWorkspaceDestination({
      type: "project",
      projectId: "project-1",
    });
    assert.strictEqual(omitted.type, "project");
    if (omitted.type === "project") {
      assert.isUndefined(omitted.folderMode);
    }

    const switchMode = yield* decodeThreadWorkspaceDestination({
      type: "project",
      projectId: "project-1",
      folderMode: "switch",
    });
    assert.strictEqual(switchMode.type, "project");
    if (switchMode.type === "project") {
      assert.strictEqual(switchMode.folderMode, "switch");
    }

    const keepFolderMode = yield* decodeThreadWorkspaceDestination({
      type: "project",
      projectId: "project-1",
      folderMode: "keep-folder",
    });
    assert.strictEqual(keepFolderMode.type, "project");
    if (keepFolderMode.type === "project") {
      assert.strictEqual(keepFolderMode.folderMode, "keep-folder");
    }

    const invalid = yield* Effect.exit(
      decodeThreadWorkspaceDestination({
        type: "project",
        projectId: "project-1",
        folderMode: "invalid",
      }),
    );
    assert.strictEqual(invalid._tag, "Failure");
  }),
);
