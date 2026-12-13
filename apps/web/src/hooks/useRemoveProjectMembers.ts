import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { planProjectRemoval } from "@t3tools/client-runtime/state/projects";
import { mapAtomCommandResult, settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useGT } from "gt-react";

import { DraftId, useComposerDraftStore } from "../composerDraftStore";
import { m as resolveMessage } from "../i18n/messages";
import { releaseProjectDraftUploads } from "../lib/composerDraftUploads";
import { readLocalApi } from "../localApi";
import type { SidebarProjectGroupMember, SidebarProjectSnapshot } from "../sidebarProjectGrouping";
import { useThreadShells, waitForProjectRemoval } from "../state/entities";
import { readUnloadedThreadCount } from "../state/olderSettledShelf";
import { projectEnvironment } from "../state/projects";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { checkProjectAccess, reportProjectFailure } from "./useProjectGroupUpdate";

const NOT_REMOVED = { removed: false, isWholeGroup: false } as const;

/** Removes project checkouts and their threads, after asking unless nothing would be lost. */
export function useRemoveProjectMembers() {
  const gt = useGT();
  const threads = useThreadShells();
  const deleteProject = useOrchestrationCommand(projectEnvironment.delete, {
    reportFailure: false,
  });

  return async (input: {
    readonly group: SidebarProjectSnapshot;
    readonly members: ReadonlyArray<SidebarProjectGroupMember>;
    readonly hasOtherMembers: boolean;
    /** Every checkout of the project, when `group` is only one machine's slice of it. */
    readonly allMembers?: ReadonlyArray<SidebarProjectGroupMember>;
    /** Skip the confirmation when no thread would be deleted with the project. */
    readonly skipConfirmWhenEmpty?: boolean;
  }) => {
    const { group, members, hasOtherMembers } = input;
    const allMembers = input.allMembers ?? group.memberProjects;
    if (checkProjectAccess(members, gt`Failed to remove project`)) return NOT_REMOVED;
    const api = readLocalApi();
    if (!api) return NOT_REMOVED;

    const unloadedThreadCount = readUnloadedThreadCount(members, threads);
    const { projectThreads, isWholeGroup, confirmationMessage } = planProjectRemoval(
      {
        members,
        groupMemberCount: group.memberProjects.length,
        hasOtherMembers,
        displayName: group.displayName,
        threads,
        unloadedThreadCount,
      },
      resolveMessage,
    );
    const empty = projectThreads.length === 0 && unloadedThreadCount === 0;
    if (!(empty && input.skipConfirmWhenEmpty)) {
      const confirmed = await settlePromise(() =>
        api.dialogs.confirm(confirmationMessage, { variant: "destructive" }),
      );
      if (confirmed._tag === "Failure" || !confirmed.value) return NOT_REMOVED;
      if (checkProjectAccess(members, gt`Failed to remove project`)) return NOT_REMOVED;
    }

    const draftStore = useComposerDraftStore.getState();
    const remainingMember = allMembers.find(
      (candidate) =>
        !members.some(
          (member) =>
            member.environmentId === candidate.environmentId && member.id === candidate.id,
        ),
    );
    for (const member of members) {
      if (checkProjectAccess([member], gt`Failed to remove project`)) return NOT_REMOVED;
      const memberThreads = projectThreads.filter(
        (thread) => thread.environmentId === member.environmentId && thread.projectId === member.id,
      );
      const result = mapAtomCommandResult(
        await deleteProject({
          environmentId: member.environmentId,
          input: {
            projectId: member.id,
            force: true,
          },
        }),
        () => undefined,
      );
      if (result._tag === "Failure") {
        reportProjectFailure(gt`Failed to remove "${{ title: member.title }}"`, result);
        return NOT_REMOVED;
      }
      const projectRef = scopeProjectRef(member.environmentId, member.id);
      await waitForProjectRemoval(projectRef);
      releaseProjectDraftUploads(
        projectRef,
        memberThreads.map((thread) => scopeThreadRef(thread.environmentId, thread.id)),
      );
      // A checkout holds its ordinary draft plus one draft per thread group; move them all.
      if (remainingMember) {
        const drafts = Object.entries(useComposerDraftStore.getState().draftThreadsByThreadKey);
        for (const [draftId, draft] of drafts) {
          if (draft.environmentId !== member.environmentId || draft.projectId !== member.id) {
            continue;
          }
          if (draft.promotedTo) continue;
          draftStore.setDraftThreadContext(DraftId.make(draftId), {
            projectRef: scopeProjectRef(remainingMember.environmentId, remainingMember.id),
            environmentSelection: "manual",
            loadBalancedEnvironmentId: null,
          });
        }
      }
      draftStore.clearProjectDraftThreadId(projectRef);
    }
    return { removed: true, isWholeGroup };
  };
}
