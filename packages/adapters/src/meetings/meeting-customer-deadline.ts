import type { JobPublisher } from "@rakazo/adapter-kit";
import { RetryJobLaterError } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import type { MeetingConnections } from "./meeting-connections.js";
import { isMeetingKeyInvalid } from "./meeting-connections.js";
import { SESSION_ACTIONS, workKey } from "./meeting-jobs.js";
import { meetingErrors } from "./meeting-observation.js";

const MINUTE = 60_000;
/** How long after a meeting's limit VNBot first asks the bot to leave for good. */
export const SHUTDOWN_GRACE = 5 * MINUTE;
export const TRANSCRIPT_DEADLINE = 15 * MINUTE;
const KEY_RECHECK = 5 * MINUTE;

type Session = Awaited<ReturnType<PrismaClient["meetingSession"]["findUniqueOrThrow"]>>;
type Ending = "meeting_key_invalid" | "meeting_shutdown_unconfirmed" | "disconnected" | undefined;

/** Until this moment every provider fault is retried; after it the meeting closes whatever happens. */
export function customerDeadline(row: Pick<Session, "closedAt" | "expiresAt">) {
  return row.closedAt
    ? row.closedAt.getTime() + TRANSCRIPT_DEADLINE
    : row.expiresAt.getTime() + 2 * SHUTDOWN_GRACE;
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
  deps: { prisma: PrismaClient; jobs: JobPublisher; connections?: MeetingConnections },
  row: Session,
  { error, disconnecting, signal }: { error: unknown; disconnecting: boolean; signal: AbortSignal },
) {
  const past = customerDeadline(row) <= Date.now();
  const refused = isMeetingKeyInvalid(error);
  const revoked =
    refused && (await deps.connections?.keyRevoked(row.spaceId, row.connectionId ?? "", signal));
  // Without a bot, or when the owner is disconnecting anyway, there is nothing to wait for.
  if (revoked && (past || disconnecting || !(row.externalId || row.requestedAt)))
    return closeCustomerMeeting(deps, row, "meeting_key_invalid");
  if (past) {
    const closed = disconnecting ? "disconnected" : undefined;
    return closeCustomerMeeting(deps, row, row.closedAt ? closed : "meeting_shutdown_unconfirmed");
  }
  if (revoked) {
    // The provider can refuse a good key for a few minutes, so say so and keep asking.
    await deps.prisma.meetingSession.updateMany({
      where: { id: row.id, closedAt: null },
      data: { error: "meeting_key_invalid" },
    });
    throw new RetryJobLaterError(KEY_RECHECK, { held: true, cause: error });
  }
  if (refused) throw new Error("Meeting provider refused a working key", { cause: error });
  throw error;
}
