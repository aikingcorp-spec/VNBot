import type { MeetingObservation } from "@rakazo/adapter-kit";
import type { Prisma, PrismaClient } from "@rakazo/db";

type Session = Awaited<ReturnType<PrismaClient["meetingSession"]["findUniqueOrThrow"]>>;
type ObservationAction = "leave" | "transcript";

/** Shown while VNBot keeps trying, and cleared by the next answer. */
const passingErrors = ["meeting_rate_limited", "meeting_key_invalid"];

export const meetingErrors = {
  admission: "meeting_admission_failed",
  capture: "meeting_capture_failed",
  transcript: "meeting_transcript_failed",
  join: "meeting_join_failed",
};

export function nextObservation(
  row: Session,
  event: MeetingObservation,
): {
  data?: Prisma.MeetingSessionUpdateInput;
  actions: ObservationAction[];
} {
  const actions: ObservationAction[] = [];
  if (
    row.status === "ready" ||
    (row.status === "ended" && row.transcriptId) ||
    (row.status === "failed" &&
      row.closedAt &&
      (event.status === "ended" || event.status === "processing") &&
      !event.recordingId)
  )
    return { actions };
  if (!event.status) return { actions };
  if (event.recordingId && row.recordingId && event.recordingId !== row.recordingId)
    return { actions };
  if (
    row.connectionId &&
    row.status === event.status &&
    row.receivedAt?.getTime() === event.occurredAt.getTime() &&
    (!event.recordingId || row.recordingId === event.recordingId) &&
    (!event.transcriptId || row.transcriptId === event.transcriptId)
  ) {
    return { actions };
  }
  let status = event.status;
  let closedAt = row.closedAt;
  if (event.status === "processing" || event.status === "ended") {
    // A customer's meeting has no webhook: seen hours late, it still gets time to be transcribed.
    const seenLate = row.connectionId ? Date.now() - 60 * 60_000 : 0;
    closedAt ??= new Date(Math.max(event.occurredAt.getTime(), seenLate));
    if (event.status === "ended" && row.recordingId) status = "processing";
    if (event.recordingId) actions.push("transcript");
  } else if (event.status === "failed") {
    if (event.error === "join" || event.error === "admission") closedAt ??= event.occurredAt;
    else if (!closedAt) actions.push("leave");
  } else {
    if (row.status === "failed" && !row.externalId && row.requestedAt) {
      return { data: { closedAt: null }, actions: ["leave"] };
    }
    if (row.closedAt) return { actions };
    if (row.status === "leaving" || row.status === "failed") return { actions: ["leave"] };
    if (row.status === "joined" || (row.status === "waiting" && event.status === "joining"))
      return { actions };
  }
  const passing = passingErrors.includes(row.error ?? "");
  if (row.error && !passing && status === "ended") status = "failed";
  return {
    data: {
      status,
      receivedAt:
        row.receivedAt && row.receivedAt > event.occurredAt ? row.receivedAt : event.occurredAt,
      closedAt,
      ...(closedAt ? { activeKey: null } : {}),
      recordingId: event.recordingId ?? row.recordingId,
      transcriptId: event.transcriptId ?? row.transcriptId,
      ...(event.error ? { error: meetingErrors[event.error] } : passing ? { error: null } : {}),
    },
    actions,
  };
}
