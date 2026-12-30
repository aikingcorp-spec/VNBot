// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import type { JobPublisher } from "@rakazo/adapter-kit";
import { RetryJobLaterError } from "@rakazo/adapter-kit";
import { ClientError } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { meetingErrors } from "../meeting-observation.js";
import type { MeetingConnections } from "./meeting-connections.js";
import { isMeetingKeyInvalid } from "./meeting-connections.js";
import { SESSION_ACTIONS, workKey } from "./meeting-jobs.js";

const MINUTE = 60_000;
/** How long after a meeting's limit VNBot first asks the bot to leave for good. */
export const SHUTDOWN_GRACE = 5 * MINUTE;
export const TRANSCRIPT_DEADLINE = 15 * MINUTE;
/** A long meeting can take the provider an hour to transcribe, with VNBot looking in late. */
export const CUSTOMER_TRANSCRIPT_DEADLINE = 120 * MINUTE;
const KEY_RECHECK = 5 * MINUTE;

type Session = Awaited<ReturnType<PrismaClient["meetingSession"]["findUniqueOrThrow"]>>;
type Ending =
  | "meeting_key_invalid"
  | "meeting_shutdown_unconfirmed"
  | "meeting_credit_exhausted"
  | "disconnected"
  | undefined;

/** Until this moment every provider fault is retried; after it the meeting closes whatever happens. */
export function customerDeadline(
  row: Pick<Session, "closedAt" | "expiresAt">,
  disconnecting = false,
) {
  if (!row.closedAt) return row.expiresAt.getTime() + 2 * SHUTDOWN_GRACE;
  // Nobody waits for the transcript of a connection being removed.
  const wait = disconnecting ? TRANSCRIPT_DEADLINE : CUSTOMER_TRANSCRIPT_DEADLINE;
  return row.closedAt.getTime() + wait;
}

/** Closes a customer's meeting without the provider and drops its remaining work. */
export async function closeCustomerMeeting(
  { prisma, jobs }: { prisma: PrismaClient; jobs: JobPublisher },
  row: Session,
  ending: Ending,
) {
  return prisma.$transaction(async (tx) => {
    // The current action may have moved the row to leaving, processing or ready.
    // The per-session lease still owns the work and the latest state.
    const where = { id: row.id, spaceId: row.spaceId, connectionId: row.connectionId };
    const current = await tx.meetingSession.findFirst({
      where,
      select: { status: true, closedAt: true },
    });
    if (!current || (ending === "meeting_shutdown_unconfirmed" && current.closedAt)) return false;
    const ready = current.status === "ready";
    const { count } = await tx.meetingSession.updateMany({
      where,
      data: {
        status: ready ? "ready" : ending === "disconnected" ? "ended" : "failed",
        closedAt: current.closedAt ?? new Date(),
        activeKey: null,
        meetingUrl: null,
        // The provider deletes the recording itself when the retention set at join ends.
        ...(ending !== "meeting_shutdown_unconfirmed" && { recordingId: null }),
        ...(ending === "disconnected"
          ? { error: null }
          : ending
            ? { error: ending }
            : !ready && { error: meetingErrors.transcript }),
      },
    });
    for (const action of SESSION_ACTIONS) await jobs.cancelIn(tx, workKey(row.id, action));
    return count > 0;
  });
}

/**
 * Decides what a provider fault means for a customer's meeting: throws to have the work retried,
 * or closes the meeting once its deadline has passed. Returns whether the meeting was closed.
 */
export async function settleCustomerFault(
  deps: {
    prisma: PrismaClient;
    jobs: JobPublisher;
    connections?: MeetingConnections;
    notify: () => Promise<unknown>;
  },
  row: Session,
  { error, disconnecting, signal }: { error: unknown; disconnecting: boolean; signal: AbortSignal },
) {
  // The meeting asked for one more look after its bot agreed to leave.
  if (error instanceof RetryJobLaterError && error.held) throw error;
  const left = customerDeadline(row, disconnecting) - Date.now();
  const past = left <= 0;
  const refused = isMeetingKeyInvalid(error);
  const revoked =
    refused && (await deps.connections?.keyRevoked(row.spaceId, row.connectionId ?? "", signal));
  // Without a bot, or when the owner is disconnecting anyway, there is nothing to wait for.
  if (revoked && (past || disconnecting || !(row.externalId || row.requestedAt)))
    return closeCustomerMeeting(deps, row, "meeting_key_invalid");
  if (past) {
    const unpaid = error instanceof ClientError && error.code === "meeting_credit_exhausted";
    const closed = disconnecting ? "disconnected" : unpaid ? "meeting_credit_exhausted" : undefined;
    return closeCustomerMeeting(deps, row, row.closedAt ? closed : "meeting_shutdown_unconfirmed");
  }
  if (revoked) {
    // The provider can refuse a good key for a few minutes, so say so and keep asking.
    await deps.prisma.meetingSession.updateMany({
      where: { id: row.id, closedAt: null },
      data: { error: "meeting_key_invalid" },
    });
    await deps.notify();
  }
  if (error instanceof RetryJobLaterError) throw error;
  // The queue's own backoff would outgrow the deadline, so the wait is chosen here.
  throw new RetryJobLaterError(Math.min(KEY_RECHECK, left), { held: true, cause: error });
}
