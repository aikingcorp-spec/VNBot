import type {
  AgentHomeStore,
  ArtifactStore,
  JobPublisher,
  SandboxProvider,
  SecretStore,
} from "@rakazo/adapter-kit";
import { GROUP_MEMBER_MIN } from "@rakazo/contracts";
import { ACTIVE_RUN_STATUSES } from "@rakazo/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  cancelRunsInTransaction,
  deletePageShareSecrets,
  expireComputerExecutionLeases,
  pageImageStorageKeys,
  rowLockClause,
  runAsSystemInTransaction,
} from "@rakazo/db";
import type { MeetingCalendarService } from "../meetings/calendar/calendar-service.js";
import type { MeetingService } from "../meetings/meeting-service.js";
import type { MemoryProviderResolver } from "../memory/memory-provider-factory.js";

export type BotLifecycleDeps = {
  meetingCalendar?: Pick<MeetingCalendarService, "prepareCalendarCleanup">;
  meetings?: Pick<MeetingService, "recordBotRetirements" | "retireDeletedBotSessions">;
  prisma: PrismaClient;
  sandbox: SandboxProvider;
  home: AgentHomeStore;
  jobs: JobPublisher;
  events?: Pick<ThreadEvents, "publishSpaceChange">;
  dataDir?: string;
  memoryProviders?: MemoryProviderResolver;
  artifacts?: ArtifactStore;
  /** Removes deleted page links' sealed tokens from a remote secret store. */
  secretStore?: Pick<SecretStore, "delete">;
  messagingInstallations?: {
    removeForBot(bot: { id: string; spaceId: string; userId: string }): Promise<void>;
  };
};

export type LifecycleBot = {
  id: string;
  spaceId: string;
  name: string;
  userId: string;
  archivedAt: Date | null;
  computerId?: string | null;
  webhookSecretId?: string | null;
};

/** Called with the bot locked. A restore must never reactivate a whole calendar. */
export async function releaseCalendarAutoJoin(
  tx: Prisma.TransactionClient,
  botId: string,
  deps: Pick<BotLifecycleDeps, "meetingCalendar" | "jobs">,
  retainedUsers: string[] = [],
) {
  const removed = await runAsSystemInTransaction(
    tx,
    "release calendar rules for members losing bot access",
    () =>
      tx.$queryRaw<{ connectionId: string }[]>`
      DELETE FROM meeting_calendar_rules r USING meeting_calendar_connections c
      WHERE r."botId" = ${botId} AND c.id = r."connectionId"
        AND NOT (c."userId" = ANY(${retainedUsers}::text[]))
      RETURNING r."connectionId"
    `,
  );
  if (!removed.length) return;
  const ids = [...new Set(removed.map(({ connectionId }) => connectionId))];
  await runAsSystemInTransaction(
    tx,
    "withdraw future reservations for the retired bot",
    () =>
      tx.$executeRaw`UPDATE meeting_calendar_bookings b SET withdrawn = true
      FROM meeting_sessions s WHERE s.id = b."sessionId" AND s."botId" = ${botId}
        AND b."connectionId" = ANY(${ids}::text[]) AND b."startsAt" > NOW()`,
  );
  if (deps.meetingCalendar) return deps.meetingCalendar.prepareCalendarCleanup(tx, ids);
  // The provider can be temporarily disabled. Keep cleanup durable until it returns.
  await deps.jobs.enqueueManyIn(
    tx,
    ids.map((connectionId) => ({
      name: "meeting.calendar-sync" as const,
      payload: { connectionId },
      queueName: `meeting-calendar:${connectionId}`,
      replaceKey: `meeting-calendar:retire:${connectionId}:${botId}`,
    })),
  );
}

type DissolvableGroup = {
  members: ReadonlyArray<{ botId: string; bot: { archivedAt: Date | null } }>;
};

/**
 * Groups left with fewer than two active bots once `botId` is gone.
 * Removal and its preview both decide here, so the warning names what the delete removes.
 */
export function groupsDissolvedByRemovingBot<T extends DissolvableGroup>(
  groups: readonly T[],
  botId: string,
): T[] {
  return groups.filter((group) => {
    const activeMembersAfterDeletion = group.members.filter(
      (member) => member.botId !== botId && member.bot.archivedAt === null,
    ).length;
    return activeMembersAfterDeletion < GROUP_MEMBER_MIN;
  });
}

export async function detachBotFromGroups(tx: Prisma.TransactionClient, botId: string) {
  await tx.$queryRaw<Array<{ id: string }>>`
    SELECT groups.id
    FROM chat_groups AS groups
    INNER JOIN chat_group_members AS members ON members."groupId" = groups.id
    WHERE members."botId" = ${botId}
    ORDER BY groups.id
    ${rowLockClause("update", { of: ["groups"] })}
  `;
  const affectedGroups = await tx.chatGroup.findMany({
    where: { members: { some: { botId } } },
    include: {
      members: {
        select: { botId: true, bot: { select: { archivedAt: true } } },
      },
      thread: { select: { id: true, historyCompactionGeneration: true } },
    },
  });
  const dissolvedGroupIds = groupsDissolvedByRemovingBot(affectedGroups, botId).map(
    (group) => group.id,
  );
  const dissolvedGroupIdSet = new Set(dissolvedGroupIds);
  const dissolvedThreadIds = affectedGroups
    .filter((group) => dissolvedGroupIdSet.has(group.id))
    .flatMap((group) => (group.thread ? [group.thread.id] : []));
  // Capture all learners before the group cascades away, including bots no longer in it.
  const learners = dissolvedThreadIds.length
    ? await tx.run.findMany({
        where: { threadId: { in: dissolvedThreadIds } },
        distinct: ["threadId", "botId"],
        select: { threadId: true, botId: true },
      })
    : [];
  const memory = affectedGroups
    .filter((group) => dissolvedGroupIdSet.has(group.id))
    .flatMap((group) =>
      group.thread
        ? [
            {
              threadId: group.thread.id,
              generation: group.thread.historyCompactionGeneration,
              botIds: [
                ...new Set([
                  ...group.members.map((member) => member.botId),
                  ...learners
                    .filter((run) => run.threadId === group.thread!.id)
                    .map((run) => run.botId),
                ]),
              ],
            },
          ]
        : [],
    );
  const activeRuns = dissolvedThreadIds.length
    ? await tx.run.findMany({
        where: {
          threadId: { in: dissolvedThreadIds },
          status: { in: [...ACTIVE_RUN_STATUSES] },
        },
        select: {
          id: true,
          taskId: true,
          userId: true,
          spaceId: true,
          botId: true,
          bot: {
            select: {
              computer: { select: { homeKey: true, kind: true, providerRef: true, state: true } },
            },
          },
        },
      })
    : [];
  const cancelledRuns = await cancelRunsInTransaction(tx, activeRuns, new Date());
  if (cancelledRuns.length) {
    const runIds = cancelledRuns.map((run) => run.id);
    await expireComputerExecutionLeases(tx, { runId: { in: runIds } });
  }
  if (affectedGroups.length) {
    await tx.chatGroupMember.deleteMany({ where: { botId } });
  }
  const groupArtifacts = dissolvedGroupIds.length
    ? await tx.artifact.findMany({
        where: { groupId: { in: dissolvedGroupIds } },
        select: { storageKey: true },
      })
    : [];
  const pageShareSecrets = dissolvedGroupIds.length
    ? await deletePageShareSecrets(tx, { groupId: { in: dissolvedGroupIds } })
    : [];
  const pageImageKeys = dissolvedGroupIds.length
    ? await pageImageStorageKeys(tx, { groupId: { in: dissolvedGroupIds } })
    : [];
  if (dissolvedGroupIds.length) {
    await tx.chatGroup.deleteMany({ where: { id: { in: dissolvedGroupIds } } });
  }
  return {
    removedGroupIds: dissolvedGroupIds,
    memory,
    artifactKeys: [...groupArtifacts.map((artifact) => artifact.storageKey), ...pageImageKeys],
    pageShareSecrets,
    cancelledRuns: cancelledRuns.map((run) => ({
      id: run.id,
      botId: run.botId,
      computer: run.bot.computer,
    })),
  };
}
