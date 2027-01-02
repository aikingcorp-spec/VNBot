// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import type { JobPublisher, MeetingProvider } from "@rakazo/adapter-kit";
import { RetryJobLaterError } from "@rakazo/adapter-kit";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { rowLockClause, runAsSystemInTransaction, withLease } from "@rakazo/db";
import { keepDeletedBotMeetingsCounted } from "../meeting-allowance.js";
import type { MeetingConnections } from "./meeting-connections.js";
import type { Job, Work } from "./meeting-jobs.js";
import { BACKUP_AFTER, SESSION_ACTIONS, workJob, workKey } from "./meeting-jobs.js";

type RetirementDeps = {
  prisma: PrismaClient;
  jobs: JobPublisher;
  provider?: MeetingProvider;
  connections?: MeetingConnections;
};

function retirementDeadlineKey(sessionId: string) {
  return `${workKey(sessionId, "retire")}:deadline`;
}

export async function recordBotMeetingRetirements(
  deps: RetirementDeps,
  tx: Prisma.TransactionClient,
  bot: { spaceId: string; id: string },
) {
  await keepDeletedBotMeetingsCounted(tx, bot);
  const providerId = deps.provider?.describe().id;
  if (!providerId && !deps.connections) return [];
  return runAsSystemInTransaction(tx, "record provider cleanup for a deleted bot", async () => {
    const customer = await recordCustomerRetirements(deps, tx, bot);
    const shared = providerId ? await recordSharedRetirements(deps.jobs, tx, providerId, bot) : [];
    return [...customer, ...shared];
  });
}

export async function recordAccountMeetingRetirements(
  deps: RetirementDeps,
  tx: Prisma.TransactionClient,
  userId: string,
) {
  if (!deps.connections) return [];
  return runAsSystemInTransaction(tx, "record provider cleanup for a deleted account", async () => {
    const jobs = await recordCustomerRetirements(deps, tx, { userId });
    // The account is being removed, including meeting sessions on its transferred bots.
    await tx.meetingSession.deleteMany({ where: { userId, connectionId: { not: null } } });
    return jobs;
  });
}

async function recordCustomerRetirements(
  { connections, jobs }: RetirementDeps,
  tx: Prisma.TransactionClient,
  scope: { spaceId: string; id: string } | { userId: string },
): Promise<Job[]> {
  if (!connections) return [];
  const where =
    "userId" in scope ? { userId: scope.userId } : { botId: scope.id, spaceId: scope.spaceId };
  // Capture requestedAt after any in-flight dispatch has recorded its attempt.
  if ("userId" in scope) {
    await tx.$queryRaw`SELECT id FROM meeting_sessions WHERE "userId" = ${scope.userId}
      AND "connectionId" IS NOT NULL ${rowLockClause("update")}`;
  } else {
    await tx.$queryRaw`SELECT id FROM meeting_sessions WHERE "botId" = ${scope.id}
      AND "spaceId" = ${scope.spaceId} AND "connectionId" IS NOT NULL ${rowLockClause("update")}`;
  }
  const sessions = await tx.meetingSession.findMany({
    where: {
      ...where,
      connectionId: { not: null },
      OR: [
        { externalId: { not: null }, closedAt: null },
        { requestedAt: { not: null }, closedAt: null },
        { recordingId: { not: null } },
        { status: "processing" },
        { error: "meeting_shutdown_unconfirmed" },
      ],
    },
    select: {
      id: true,
      connectionId: true,
      spaceId: true,
      provider: true,
      externalId: true,
      recordingId: true,
      closedAt: true,
      requestedAt: true,
      expiresAt: true,
      status: true,
      error: true,
    },
  });
  if (!sessions.length) return [];
  const saved = await connections.saveRetirements(tx, sessions);
  const cleanup: Job[] = [];
  const deadlines: Job[] = [];
  for (const { sessionId, expiresAt, ...scope } of saved) {
    for (const action of SESSION_ACTIONS) await jobs.cancelIn(tx, workKey(sessionId, action));
    cleanup.push(
      workJob({ id: sessionId, ...scope }, "retire", new Date(Date.now() + BACKUP_AFTER)),
    );
    // Erase the credential even if the ordinary cleanup job can no longer retry.
    deadlines.push({
      ...workJob({ id: sessionId, ...scope }, "retire", expiresAt),
      replaceKey: retirementDeadlineKey(sessionId),
    });
  }
  await jobs.enqueueManyIn(tx, [...cleanup, ...deadlines]);
  return cleanup;
}

async function recordSharedRetirements(
  jobs: JobPublisher,
  tx: Prisma.TransactionClient,
  providerId: string,
  bot: { spaceId: string; id: string },
) {
  const sessions = await tx.meetingSession.findMany({
    where: {
      botId: bot.id,
      spaceId: bot.spaceId,
      connectionId: null,
      provider: providerId,
      OR: [
        { externalId: { not: null }, closedAt: null },
        { recordingId: { not: null } },
        { scheduledFor: { not: null }, closedAt: null },
      ],
    },
    select: {
      id: true,
      spaceId: true,
      externalId: true,
      recordingId: true,
      closedAt: true,
      scheduledFor: true,
    },
  });
  const retirements = sessions.map((row) => {
    const job = workJob(row, "expire", new Date(Date.now() + BACKUP_AFTER));
    job.payload.detached = {
      provider: providerId,
      scheduled: !!row.scheduledFor && !row.closedAt,
      externalId: row.closedAt ? undefined : (row.externalId ?? undefined),
      recordingId: row.recordingId ?? undefined,
    };
    return job;
  });
  if (retirements.length) await jobs.enqueueManyIn(tx, retirements);
  return retirements;
}

export async function retireDeletedMeeting(
  deps: RetirementDeps,
  payload: Work,
  signal: AbortSignal,
) {
  if (payload.connectionId) {
    if (payload.spaceId && payload.action === "retire") {
      await retireDeletedCustomerMeeting(
        deps,
        payload.sessionId,
        payload.spaceId,
        payload.connectionId,
        signal,
      );
    }
    return;
  }

  const retired = payload.detached;
  const { prisma, provider } = deps;
  if (!retired || provider?.describe().id !== retired.provider) return;
  if (retired.externalId || retired.scheduled) {
    const current = retired.externalId
      ? await provider.get(retired.externalId, signal)
      : await withLease(
          prisma,
          `meeting-schedule:${payload.sessionId}`,
          { ttlMs: 30_000, signal },
          (held) => provider.find(payload.sessionId, held.signal),
        );
    const alreadyLeft =
      current?.status === "ended" ||
      current?.status === "processing" ||
      (current?.status === "failed" && (current.error === "join" || current.error === "admission"));
    if (current && !alreadyLeft) {
      await provider.leave(current.externalId, signal, { scheduled: !!retired.scheduled });
    }
    if (current?.recordingId) await provider.deleteRecording(current.recordingId, signal);
  }
  if (retired.recordingId) await provider.deleteRecording(retired.recordingId, signal);
}

async function retireDeletedCustomerMeeting(
  { prisma, connections, jobs }: RetirementDeps,
  sessionId: string,
  spaceId: string,
  connectionId: string,
  signal: AbortSignal,
) {
  const where = { sessionId, spaceId, connectionId };
  const row = await prisma.meetingRetirement.findFirst({ where });
  if (!row) return;
  if (connections) await connections.retireDeletedSession(row, signal);
  else if (row.expiresAt.getTime() > Date.now())
    throw new RetryJobLaterError(60_000, { held: true });
  await prisma.$transaction(async (tx) => {
    await tx.meetingRetirement.deleteMany({ where });
    await jobs.cancelIn(tx, workKey(sessionId, "retire"));
    await jobs.cancelIn(tx, retirementDeadlineKey(sessionId));
  });
}
