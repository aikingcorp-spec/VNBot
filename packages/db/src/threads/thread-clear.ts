import type { RealtimeFanout } from "@rakazo/adapter-kit";
import { STEP_SCREENSHOT_MIME_TYPES } from "@rakazo/contracts";
import { BACKGROUND_HELPER_TRIGGER } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { expireComputerExecutionLeases } from "../computers/computers.js";
import type { Prisma, PrismaClient } from "../database/client.js";
import { THREAD_LOCK_TRANSACTION_OPTIONS } from "../database/transaction-retry.js";
import { cancelRunsInTransaction, runsForChatClear } from "../runs/cancel-runs.js";
import { publishSpaceChange } from "../spaces/space-changes.js";
import { mapProductEvent, notifyRealtime } from "./event-stream.js";
import type { appendEventInTransaction, ClearThreadInput, ClearThreadResult } from "./events.js";
import { clearThreadReads } from "./thread-reads.js";

export async function clearThreadHistory(
  prisma: PrismaClient,
  { backUpRemoval, ...input }: ClearThreadInput,
  append: typeof appendEventInTransaction,
  realtime?: RealtimeFanout,
): Promise<ClearThreadResult> {
  const committed = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // Group before thread, the order every group writer uses (see lockSpaceGroup).
    if (input.groupId) {
      await tx.$queryRaw`
        SELECT id FROM chat_groups
        WHERE id = ${input.groupId} AND "spaceId" = ${input.spaceId}
        FOR NO KEY UPDATE`;
    }
    const thread = await tx.thread.update({
      where: {
        id: input.threadId,
        spaceId: input.spaceId,
        ...(input.groupId
          ? { groupId: input.groupId }
          : input.memberUserId
            ? { memberBotId: input.botId, memberUserId: input.memberUserId }
            : { botId: input.botId }),
      },
      // Takes the thread's row lock, as every message writer does and clears its visible cache hint.
      data: { nextMessageSeq: { increment: 0 }, visibleTurnCacheJson: null },
      select: { nextMessageSeq: true, historyCompactionGeneration: true, userId: true },
    });
    await clearThreadReads(tx, input.threadId, thread.nextMessageSeq);
    const { threadIds, activeRuns } = await runsForChatClear(tx, input);
    const now = new Date();
    const runIds = (await cancelRunsInTransaction(tx, activeRuns, now)).map((run) => run.id);
    // Expire as tombstones so a still-open provider screen claim cannot reset fencing to 1.
    await expireComputerExecutionLeases(tx, { runId: { in: runIds } });
    // Capture hidden histories before deleting their source cards; other chats keep theirs.
    const helperThreads = await tx.thread.findMany({
      where: {
        spaceId: input.spaceId,
        OR: [
          {
            runs: {
              some: {
                trigger: BACKGROUND_HELPER_TRIGGER,
                sourceMessage: { threadId: { in: threadIds } },
              },
            },
          },
          ...(!input.groupId ? [{ helperBotId: input.botId, runs: { none: {} } }] : []),
        ],
      },
      select: { id: true },
    });
    const helperThreadIds = helperThreads.map((thread) => thread.id);
    const cleared = { threadId: { in: [...threadIds, ...helperThreadIds] } };
    // A reply's kept screenshots belong to its messages, so they go with them.
    const clearedRuns = await tx.message.findMany({
      where: { ...cleared, runId: { not: null } },
      select: { runId: true },
      distinct: ["runId"],
    });
    const screenshots = await tx.artifact.findMany({
      where: {
        spaceId: input.spaceId,
        mimeType: { in: STEP_SCREENSHOT_MIME_TYPES },
        runId: { in: clearedRuns.flatMap((message) => (message.runId ? [message.runId] : [])) },
      },
      select: { id: true, storageKey: true },
    });
    if (screenshots.length > 0)
      await tx.artifact.deleteMany({ where: { id: { in: screenshots.map((row) => row.id) } } });
    // The anchor cascade deletes side threads and runs before their source messages.
    await tx.message.deleteMany({
      where: { threadId: { in: [input.threadId, ...helperThreadIds] } },
    });
    await tx.event.deleteMany({ where: cleared });
    await tx.thread.updateMany({
      where: { id: { in: helperThreadIds }, historyCompactionSummary: { not: null } },
      data: { historyCompactionSummary: null, historyCompactionGeneration: { increment: 1 } },
    });
    if (thread.nextMessageSeq > 0) {
      // nextMessageSeq is not reset, so mark every deleted message as already compacted.
      // Leaving the cursor behind would let compaction re-summarize deleted history (or, reset
      // to null, immediately re-fire on the fresh conversation).
      await tx.thread.update({
        where: { id: input.threadId },
        data: {
          historyCompactedUpToSeq: thread.nextMessageSeq - 1,
          historyCompactionSummary: null,
          historyCompactionGeneration: { increment: 1 },
        },
      });
    } else {
      await tx.thread.update({
        where: { id: input.threadId },
        data: {
          historyCompactionSummary: null,
          historyCompactionGeneration: { increment: 1 },
        },
      });
    }
    if (input.groupId) {
      await tx.chatGroup.update({ where: { id: input.groupId }, data: { updatedAt: now } });
    } else {
      await tx.bot.update({
        where: { id: input.botId, spaceId: input.spaceId },
        data: { updatedAt: now },
      });
    }
    const removedStorageKeys = screenshots.map((row) => row.storageKey);
    if (removedStorageKeys.length) await backUpRemoval?.(tx, removedStorageKeys);
    const event = await append(tx, {
      ...input,
      type: "thread.cleared",
      payload: {},
    });
    return {
      event,
      userId: thread.userId,
      cancelledRunIds: runIds,
      historyCompactionGeneration: thread.historyCompactionGeneration,
      removedStorageKeys,
    };
  }, THREAD_LOCK_TRANSACTION_OPTIONS);
  await notifyRealtime(realtime, committed.event.threadId, committed.event.seq);
  if (committed.cancelledRunIds.length > 0)
    await publishSpaceChange(realtime, input.spaceId, "runs");
  if (!input.groupId && committed.userId && realtime)
    await bestEffort(
      "notify incoming calls after clearing chat",
      realtime.publish(`incoming-calls:${committed.userId}`, ""),
    );
  return {
    event: mapProductEvent(committed.event),
    cancelledRunIds: committed.cancelledRunIds,
    historyCompactionGeneration: committed.historyCompactionGeneration,
    removedStorageKeys: committed.removedStorageKeys,
  };
}
