import * as Schema from "effect/Schema";
import { NonNegativeInt, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const BrainVaultStatus = Schema.Struct({
  configuredPath: Schema.String,
  resolvedPath: Schema.NullOr(Schema.String),
  exists: Schema.Boolean,
  isGitRepo: Schema.Boolean,
  changedFiles: Schema.Array(Schema.String),
  noteCount: NonNegativeInt,
  protectedEntries: Schema.Array(Schema.String),
});
export type BrainVaultStatus = typeof BrainVaultStatus.Type;

export const BrainNoteSummary = Schema.Struct({
  relativePath: TrimmedNonEmptyString,
  title: Schema.String,
  folder: Schema.String,
  modifiedAtMs: NonNegativeInt,
  isDirty: Schema.Boolean,
});
export type BrainNoteSummary = typeof BrainNoteSummary.Type;

export const BrainStatusInput = Schema.Struct({});
export type BrainStatusInput = typeof BrainStatusInput.Type;

export const BrainInitVaultInput = Schema.Struct({
  path: TrimmedNonEmptyString,
  initGit: Schema.optional(Schema.Boolean),
});
export type BrainInitVaultInput = typeof BrainInitVaultInput.Type;

export const BrainListNotesInput = Schema.Struct({
  query: Schema.optional(Schema.String),
  projectName: Schema.optional(Schema.String),
});
export type BrainListNotesInput = typeof BrainListNotesInput.Type;

export const BrainListNotesResult = Schema.Struct({
  vault: BrainVaultStatus,
  notes: Schema.Array(BrainNoteSummary),
  matchedProjectNote: Schema.NullOr(Schema.String),
  defaultProjectsFolder: Schema.String,
});
export type BrainListNotesResult = typeof BrainListNotesResult.Type;

export const BrainReadNoteInput = Schema.Struct({
  relativePath: TrimmedNonEmptyString,
});
export type BrainReadNoteInput = typeof BrainReadNoteInput.Type;

export const BrainReadNoteResult = Schema.Struct({
  relativePath: TrimmedNonEmptyString,
  title: Schema.String,
  content: Schema.String,
  modifiedAtMs: NonNegativeInt,
  isDirty: Schema.Boolean,
});
export type BrainReadNoteResult = typeof BrainReadNoteResult.Type;

export const BrainWriteNoteInput = Schema.Struct({
  relativePath: TrimmedNonEmptyString,
  content: Schema.String,
  /** `null`: create only. A number: the note's `modifiedAtMs` when it was read. */
  expectedModifiedAtMs: Schema.optional(Schema.NullOr(NonNegativeInt)),
});
export type BrainWriteNoteInput = typeof BrainWriteNoteInput.Type;

export const BrainWriteNoteResult = Schema.Struct({
  relativePath: TrimmedNonEmptyString,
  title: Schema.String,
  modifiedAtMs: NonNegativeInt,
  isDirty: Schema.Boolean,
});
export type BrainWriteNoteResult = typeof BrainWriteNoteResult.Type;

export const BrainRevertNoteInput = Schema.Struct({
  relativePath: TrimmedNonEmptyString,
});
export type BrainRevertNoteInput = typeof BrainRevertNoteInput.Type;

export const BrainRevertNoteResult = Schema.Struct({
  relativePath: TrimmedNonEmptyString,
  content: Schema.String,
  reverted: Schema.Boolean,
});
export type BrainRevertNoteResult = typeof BrainRevertNoteResult.Type;

/** Where a Brain thread's code goes: a folder outside the vault, tracked by the thread's project. */
export const BrainGuardChooseFolderInput = Schema.Struct({
  projectId: ProjectId,
  threadId: ThreadId,
  path: TrimmedNonEmptyString,
});
export type BrainGuardChooseFolderInput = typeof BrainGuardChooseFolderInput.Type;

export const BrainGuardChooseFolderResult = Schema.Struct({
  path: TrimmedNonEmptyString,
});
export type BrainGuardChooseFolderResult = typeof BrainGuardChooseFolderResult.Type;

/** Puts back an entry the Brain guard moved out of the vault. */
export const BrainGuardRestoreInput = Schema.Struct({
  threadId: ThreadId,
  from: TrimmedNonEmptyString,
  to: TrimmedNonEmptyString,
});
export type BrainGuardRestoreInput = typeof BrainGuardRestoreInput.Type;

export const BrainGuardRestoreResult = Schema.Struct({});
export type BrainGuardRestoreResult = typeof BrainGuardRestoreResult.Type;

export const BrainVaultErrorCode = Schema.Literals([
  "not_configured",
  "not_found",
  "protected_path",
  "invalid_path",
  "not_git_repo",
  "conflict",
  "io_error",
]);
export type BrainVaultErrorCode = typeof BrainVaultErrorCode.Type;

export class BrainVaultError extends Schema.TaggedError<BrainVaultError>()("BrainVaultError", {
  message: TrimmedNonEmptyString,
  code: Schema.optional(BrainVaultErrorCode),
}) {}
