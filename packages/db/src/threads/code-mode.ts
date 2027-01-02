import { CodeModeActivity } from "@rakazo/contracts";
import { DAY_MS } from "@rakazo/core";
import { z } from "zod";
import type { PrismaClient } from "../database/client.js";
import { contentEncryptionOf } from "../encryption/content-encryption.js";
import { chatHistoryRetentionDays } from "../history/retention-days.js";

const SCRIPT_RETENTION_MS = 7 * DAY_MS;

export function codeModeCutoff(at: Date, retentionDays = chatHistoryRetentionDays()) {
  const ttl =
    retentionDays === null
      ? SCRIPT_RETENTION_MS
      : Math.min(SCRIPT_RETENTION_MS, retentionDays * DAY_MS);
  return new Date(at.getTime() - ttl);
}

const records = z.array(CodeModeActivity.extend({ runId: z.string() }));
function parseCodeModeActivity(text: string | null) {
  if (!text) return [];
  return records.parse(JSON.parse(text));
}

// One writer per run lease. Load previous attempts only on the first script.
export function codeModeRecorder(
  prisma: PrismaClient,
  run: { id: string; taskId: string; threadId: string; userId: string; spaceId: string },
  leaseOwner: string,
  leaseFence: number,
) {
  const { taskId, userId, spaceId, threadId, id: runId } = run;
  const where = {
    id: runId,
    taskId,
    userId,
    spaceId,
    threadId,
    leaseOwner,
    leaseFence,
  };
  let items: z.infer<typeof records> | undefined;
  return async (entry: CodeModeActivity) => {
    if (!contentEncryptionOf(prisma)?.ring.encryptWrites) return;
    if (!items) {
      const task = await prisma.run.findFirst({ where, select: { codeModeActivity: true } });
      if (!task) return;
      items = parseCodeModeActivity(task.codeModeActivity);
    }
    items = [...items, { ...entry, runId }].slice(-32);
    // Matches nothing once another worker took the run over; that worker records its own calls.
    await prisma.run.updateMany({ where, data: { codeModeActivity: JSON.stringify(items) } });
  };
}

// Require a surviving message in a personal thread and the original run owner.
export async function readCodeModeActivity(
  prisma: PrismaClient,
  owner: { spaceId: string; userId: string },
  messageId: string,
  threadId: string,
) {
  const byMessage = await codeModeForMessages(prisma, owner, threadId, [messageId]);
  return byMessage.get(messageId) ?? [];
}

// Use the same authorization and expiry for an account archive as a single activity lookup.
export async function codeModeForMessages(
  prisma: PrismaClient,
  { spaceId, userId }: { spaceId: string; userId: string },
  threadId: string,
  messageIds: string[],
) {
  const result = new Map<string, CodeModeActivity[]>();
  if (!messageIds.length) return result;
  const messages = await prisma.message.findMany({
    where: {
      id: { in: messageIds },
      threadId,
      thread: { spaceId, userId, groupId: null },
      runId: { not: null },
    },
    select: { id: true, runId: true },
  });
  const ids = messages.flatMap(({ runId }) => (runId ? [runId] : []));
  if (!ids.length) return result;
  const runs = await prisma.run.findMany({
    where: {
      id: { in: ids },
      spaceId,
      userId,
      threadId,
      createdAt: { gte: codeModeCutoff(new Date()) },
      codeModeActivity: { not: null },
    },
    select: { id: true, codeModeActivity: true },
  });
  const byRun = new Map(
    runs.map(
      ({ id, codeModeActivity }) =>
        [
          id,
          parseCodeModeActivity(codeModeActivity)
            .filter((record) => record.runId === id)
            .map(({ runId, ...entry }) => entry),
        ] as const,
    ),
  );
  for (const { id, runId } of messages) {
    const entries = runId ? byRun.get(runId) : undefined;
    if (entries?.length) result.set(id, entries);
  }
  return result;
}
