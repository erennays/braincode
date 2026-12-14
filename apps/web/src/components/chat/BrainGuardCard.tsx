import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  EnvironmentId,
  OrchestrationV2BrainGuardNotice,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { plural, part, T, useGT, Var } from "gt-react";
import { ShieldAlertIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";

import { isLocalEnvironmentDisabled } from "../../localEnvironment";
import { brainEnvironment } from "../../state/brain";
import { useProject, useThreadShell } from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { formatEnvironmentQueryError } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { Button } from "../ui/button";
import {
  BRAIN_GUIDE_URL,
  BrainGuardDialog,
  claimBrainGuardAutoOpen,
  dismissBrainGuardAutoOpen,
} from "./BrainGuardDialog";

/**
 * What the Brain guard did in a vault thread: the write it stopped or the files it moved out,
 * with a way to put each back and to choose where the thread's code goes.
 */
export function BrainGuardCard({
  environmentId,
  noticeId,
  threadId,
  runId,
  noticeAt,
  notice,
}: {
  readonly environmentId: EnvironmentId;
  readonly noticeId: string;
  readonly threadId: ThreadId;
  readonly runId: RunId;
  /** When the environment raised the notice, in epoch milliseconds. */
  readonly noticeAt: number;
  readonly notice: OrchestrationV2BrainGuardNotice;
}) {
  const gt = useGT();
  const thread = useThreadShell(scopeThreadRef(environmentId, threadId));
  const project = useProject(
    thread === null ? null : scopeProjectRef(environmentId, thread.projectId),
  );
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const serverConfig = environments.find(
    (environment) => environment.environmentId === environmentId,
  )?.serverConfig;
  const configuredBase = serverConfig?.settings?.newProjectBaseDirectory?.trim() ?? "";
  const canChoose = useAtomValue(brainEnvironment.guardChooseFolder.permissionAtom(environmentId));
  const canRestore = useAtomValue(brainEnvironment.guardRestore.permissionAtom(environmentId));
  const chooseFolder = useAtomCommand(brainEnvironment.guardChooseFolder, { reportFailure: false });
  const restore = useAtomCommand(brainEnvironment.guardRestore, { reportFailure: false });
  const [dialogOpen, setDialogOpen] = useState(
    () =>
      notice.codeFolder === null && claimBrainGuardAutoOpen(runId, noticeId, noticeAt, Date.now()),
  );
  const [chosenFolder, setChosenFolder] = useState<string | null>(null);
  const codeFolder = notice.codeFolder ?? chosenFolder;
  const [restored, setRestored] = useState<ReadonlySet<string>>(() => new Set());
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const desktopPickFolder = window.desktopBridge?.pickFolder;
  // The desktop picker returns a path on this computer, so only the local environment offers it.
  const pickFolder =
    desktopPickFolder !== undefined &&
    environmentId === primaryEnvironmentId &&
    !isLocalEnvironmentDisabled()
      ? () => desktopPickFolder().catch(() => null)
      : undefined;
  const count = notice.moved.length;

  return (
    <div
      data-v2-item-type="system_notice"
      className="flex min-w-0 flex-col gap-3 rounded-xl border border-warning/40 bg-card p-4"
    >
      <div className="flex min-w-0 items-start gap-3">
        <ShieldAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning-foreground" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <p className="text-sm font-medium text-foreground">
            {count === 0
              ? gt`BrainCode kept this out of your Brain: ${{ reason: notice.reason }}`
              : gt`${plural(
                  { count },
                  {
                    one: part`BrainCode moved ${{ count }} file out of your Brain`,
                    other: part`BrainCode moved ${{ count }} files out of your Brain`,
                  },
                )}`}
          </p>
          <p className="text-sm text-muted-foreground">
            {codeFolder === null ? (
              <T>Brain is for notes. Choose a project folder for this chat's code.</T>
            ) : (
              <T>
                Code for this chat goes to <Var>{codeFolder}</Var>
              </T>
            )}
          </p>
        </div>
      </div>
      {count === 0 ? null : (
        <ul className="flex flex-col gap-1">
          {notice.moved.map((entry) => (
            <li key={entry.to} className="flex min-w-0 items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground">
                {entry.to}
              </span>
              {canRestore && !restored.has(entry.to) ? (
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => {
                    void restore({
                      environmentId,
                      input: { threadId, from: entry.from, to: entry.to },
                    }).then((result) => {
                      if (result._tag === "Failure") {
                        setRestoreError(formatEnvironmentQueryError(result.cause));
                      } else {
                        setRestoreError(null);
                        setRestored((current) => new Set([...current, entry.to]));
                      }
                    });
                  }}
                >
                  <Undo2Icon aria-hidden />
                  <T>Put back</T>
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {restoreError === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {restoreError}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {codeFolder === null && canChoose && thread !== null ? (
          <Button type="button" size="xs" onClick={() => setDialogOpen(true)}>
            <T>Choose project folder</T>
          </Button>
        ) : null}
        <a
          href={BRAIN_GUIDE_URL}
          target="_blank"
          rel="noreferrer"
          className="text-xs text-primary underline-offset-4 hover:underline"
        >
          <T>Read the Brain guide</T>
        </a>
      </div>
      {thread === null || !canChoose ? null : (
        <BrainGuardDialog
          open={dialogOpen}
          onClose={() => {
            dismissBrainGuardAutoOpen(runId);
            setDialogOpen(false);
          }}
          projectTitle={project?.title ?? ""}
          baseDirectory={configuredBase.length > 0 ? configuredBase : null}
          pickFolder={pickFolder}
          choose={async (path) => {
            const result = await chooseFolder({
              environmentId,
              input: { projectId: thread.projectId, threadId, path },
            });
            if (result._tag === "Failure") return formatEnvironmentQueryError(result.cause);
            setChosenFolder(result.value.path);
            return null;
          }}
        />
      )}
    </div>
  );
}
