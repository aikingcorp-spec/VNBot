import type { Prisma } from "@rakazo/db";
import { advisoryLock, messagingOutboundLock, rowLockClause } from "@rakazo/db";

/** One conversation's queue: a person's direct messages, or one provider thread. */
export type OutboundLane = { identityId: string } | { identityId: null; threadId: string };

export type OutboundRow = Omit<Prisma.MessagingOutboundCreateManyInput, "createdAt">;

/**
 * Every writer and sender of one conversation serializes here: on the person's messaging
 * identity or the group's channel row, and on an advisory
 * lock for threads with no such row (team chat). Always in that order.
 */
export async function lockLane(tx: Prisma.TransactionClient, lane: OutboundLane) {
  if (lane.identityId === null)
    await tx.$queryRaw`SELECT id FROM messaging_channels WHERE "threadId" = ${lane.threadId} ${rowLockClause("update")}`;
  else
    await tx.$queryRaw`SELECT id FROM messaging_identities WHERE id = ${lane.identityId} ${rowLockClause("update")}`;
  // Stop receipts must use the same clock as inbound arrivals, even across different hosts.
  await advisoryLock(tx, messagingOutboundLock(laneKey(lane)));
  return tx.$queryRaw<[{ now: Date }]>`SELECT clock_timestamp() AS "now"`;
}

export function laneKey(lane: OutboundLane): string {
  return lane.identityId === null ? `thread:${lane.threadId}` : `dm:${lane.identityId}`;
}

export function laneWhere(lane: OutboundLane): Prisma.MessagingOutboundWhereInput {
  return lane.identityId === null
    ? { identityId: null, threadId: lane.threadId }
    : { identityId: lane.identityId };
}

export function laneOf(row: {
  identityId: string | null;
  threadId: string | null;
}): OutboundLane | null {
  if (row.identityId) return { identityId: row.identityId };
  if (row.threadId) return { identityId: null, threadId: row.threadId };
  return null;
}
