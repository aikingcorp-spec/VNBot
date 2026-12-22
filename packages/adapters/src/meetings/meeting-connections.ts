import { randomUUID } from "node:crypto";
import type { MeetingConnectionProvider, MeetingProvider } from "@rakazo/adapter-kit";
import { MeetingJoinRejected, RetryJobLaterError } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { hasLeftMeeting } from "@rakazo/contracts";
import { ClientError, deadlineSignal } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { runAsSystem, runAsSystemInTransaction } from "@rakazo/db";
import { EncryptedSecretStore } from "../secrets/secrets.js";

const summary = {
  id: true,
  provider: true,
  region: true,
  checkedAt: true,
  disconnecting: true,
} as const;

type Retirement = Awaited<ReturnType<PrismaClient["meetingRetirement"]["findUniqueOrThrow"]>>;
type Session = Awaited<ReturnType<PrismaClient["meetingSession"]["findUniqueOrThrow"]>>;
const RETIRE_CHECK_MS = 30_000;
const RECORDING_GRACE_MS = 15 * 60_000;

export function isMeetingKeyInvalid(error: unknown) {
  return (
    (error instanceof ClientError && error.code === "meeting_key_invalid") ||
    (error instanceof MeetingJoinRejected && error.reason === "meeting_key_invalid")
  );
}

export class MeetingConnections {
  private readonly vault: EncryptedSecretStore;

  constructor(
    private readonly prisma: PrismaClient,
    encryptionKey: string,
    readonly adapter: MeetingConnectionProvider,
  ) {
    this.vault = new EncryptedSecretStore(encryptionKey);
  }

  async status(actor: Actor, current: Awaited<ReturnType<MeetingConnections["read"]>>) {
    return {
      settings: this.adapter.settings,
      canManage: await this.isOwner(this.prisma, actor),
      current:
        current && !current.disconnecting
          ? { region: current.region, checkedAt: current.checkedAt.getTime() }
          : undefined,
      disconnecting: current?.disconnecting ?? false,
    };
  }

  read(spaceId: string) {
    return runAsSystem("read Space meeting connection status", () =>
      this.prisma.meetingConnection.findUnique({ where: { spaceId }, select: summary }),
    );
  }

  async lock(tx: Prisma.TransactionClient, spaceId: string) {
    return runAsSystemInTransaction(tx, "lock Space meeting connection", async () => {
      await tx.$queryRaw`SELECT id FROM spaces WHERE id = ${spaceId} FOR UPDATE`;
      return tx.meetingConnection.findUnique({ where: { spaceId }, select: summary });
    });
  }

  async connect(actor: Actor, apiKey: string, region: string, signal: AbortSignal) {
    await this.requireOwner(this.prisma, actor);
    if (await this.read(actor.spaceId)) throw this.alreadyConnected();
    await this.adapter.validate(apiKey, region, signal);
    const id = randomUUID();
    const sealed = await this.vault.put(
      apiKey,
      {
        ...actor,
        operationId: "meeting.connect",
        traceId: "meeting.connect",
        signal,
      },
      { recordId: this.recordId(actor.spaceId, id) },
    );

    await this.prisma.$transaction(async (tx) => {
      if (await this.lock(tx, actor.spaceId)) throw this.alreadyConnected();
      await this.requireOwner(tx, actor);
      await runAsSystemInTransaction(tx, "save Space meeting connection", () =>
        tx.meetingConnection.create({
          data: {
            id,
            spaceId: actor.spaceId,
            provider: this.adapter.describe().id,
            region,
            keyCiphertext: sealed.ciphertext,
            checkedAt: new Date(),
          },
          select: { id: true },
        }),
      );
    });
  }

  async open(spaceId: string, id: string, provider: string, signal: AbortSignal) {
    if (provider !== this.adapter.describe().id) return;
    const row = await this.prisma.meetingConnection.findFirst({
      where: { id, spaceId, provider },
      select: { keyCiphertext: true, region: true, disconnecting: true },
    });
    if (!row) return;
    const key = await this.vault.load(row.keyCiphertext, {
      recordId: this.recordId(spaceId, id),
      signal,
    });
    return { provider: this.adapter.open(key, row.region), disconnecting: row.disconnecting };
  }

  /** Asks the provider about the key itself, since one refused request can be a passing fault. */
  private async refuses(
    row: Pick<Retirement, "keyCiphertext" | "region" | "spaceId" | "connectionId">,
    signal: AbortSignal,
  ) {
    const key = await this.vault.load(row.keyCiphertext, {
      recordId: this.recordId(row.spaceId, row.connectionId),
      signal,
    });
    try {
      await this.adapter.validate(key, row.region, signal);
      return false;
    } catch (error) {
      return isMeetingKeyInvalid(error);
    }
  }

  async keyRevoked(spaceId: string, connectionId: string, signal: AbortSignal) {
    const row = await this.prisma.meetingConnection.findFirst({
      where: { id: connectionId, spaceId },
      select: { keyCiphertext: true, region: true },
    });
    return !row || this.refuses({ ...row, spaceId, connectionId }, signal);
  }

  async saveRetirements(
    tx: Prisma.TransactionClient,
    sessions: Pick<
      Session,
      | "id"
      | "spaceId"
      | "connectionId"
      | "provider"
      | "externalId"
      | "recordingId"
      | "closedAt"
      | "requestedAt"
      | "expiresAt"
      | "status"
      | "error"
    >[],
  ) {
    const connections = await tx.meetingConnection.findMany({
      where: { id: { in: sessions.flatMap((row) => row.connectionId ?? []) } },
      select: { id: true, spaceId: true, provider: true, region: true, keyCiphertext: true },
    });
    const byId = new Map(connections.map((row) => [row.id, row]));
    const retirements = sessions.flatMap((row): Retirement[] => {
      const connection = row.connectionId && byId.get(row.connectionId);
      if (
        !connection ||
        connection.spaceId !== row.spaceId ||
        connection.provider !== row.provider
      ) {
        return [];
      }
      const checkParticipant =
        !row.closedAt ||
        row.status === "processing" ||
        row.error === "meeting_shutdown_unconfirmed";
      // The deployment key and the sealing record ID survive deletion of the Space.
      return [
        {
          sessionId: row.id,
          connectionId: connection.id,
          spaceId: row.spaceId,
          provider: connection.provider,
          region: connection.region,
          keyCiphertext: connection.keyCiphertext,
          externalId: checkParticipant ? row.externalId : null,
          recordingId: row.recordingId,
          findParticipant: checkParticipant && Boolean(row.requestedAt && !row.externalId),
          // A bot that may still be in the call needs its key until the meeting must be over.
          expiresAt: new Date(
            Math.max(Date.now(), checkParticipant ? row.expiresAt.getTime() : 0) +
              RECORDING_GRACE_MS,
          ),
        },
      ];
    });
    return tx.meetingRetirement.createManyAndReturn({
      data: retirements,
      skipDuplicates: true,
      select: { sessionId: true, spaceId: true, connectionId: true, expiresAt: true },
    });
  }

  /** Returning lets the caller erase the key. Past the deadline this is the one last attempt. */
  async retireDeletedSession(row: Retirement, signal: AbortSignal) {
    const remaining = row.expiresAt.getTime() - Date.now();
    if (row.provider !== this.adapter.describe().id) {
      if (remaining <= 0) return;
      throw new RetryJobLaterError(Math.min(RETIRE_CHECK_MS, remaining), { held: true });
    }
    const attemptSignal = remaining > 0 ? deadlineSignal(remaining, signal) : signal;
    try {
      const key = await this.vault.load(row.keyCiphertext, {
        recordId: this.recordId(row.spaceId, row.connectionId),
        signal: attemptSignal,
      });
      const provider = this.adapter.open(key, row.region);
      const current = row.externalId
        ? await provider.get(row.externalId, attemptSignal)
        : row.findParticipant
          ? await provider.find(row.sessionId, attemptSignal)
          : null;
      if (row.findParticipant) {
        // A join with a lost response can become visible once the provider finishes creating it.
        if (!current) throw new RetryJobLaterError(RETIRE_CHECK_MS);
        await this.prisma.meetingRetirement.update({
          where: { sessionId: row.sessionId },
          data: { externalId: current.externalId, findParticipant: false },
        });
      }
      const alreadyLeft =
        !current ||
        current.status === "ended" ||
        (current.status === "processing" && (current.recordingId || row.recordingId)) ||
        (current.status === "failed" &&
          (current.error === "join" || current.error === "admission"));
      let recordingId = current?.recordingId;
      if (!alreadyLeft) {
        if (current.status === "processing") throw new RetryJobLaterError(RETIRE_CHECK_MS);
        const left = await provider.leave(current.externalId, attemptSignal, {
          scheduled: !current.status,
        });
        if (left?.status !== "ended") throw new RetryJobLaterError(RETIRE_CHECK_MS);
        recordingId ??= left.recordingId;
      }
      if (recordingId && !row.recordingId) {
        await this.prisma.meetingRetirement.update({
          where: { sessionId: row.sessionId },
          data: { recordingId },
        });
      }
      if (row.recordingId) await provider.deleteRecording(row.recordingId, attemptSignal);
      if (recordingId && recordingId !== row.recordingId) {
        await provider.deleteRecording(recordingId, attemptSignal);
      }
    } catch (error) {
      if (isMeetingKeyInvalid(error) && (await this.refuses(row, attemptSignal))) return;
      const retryUntil = row.expiresAt.getTime() - Date.now();
      if (retryUntil <= 0) return;
      const delay = error instanceof RetryJobLaterError ? error.delayMs : RETIRE_CHECK_MS;
      throw new RetryJobLaterError(Math.min(delay, retryUntil), { held: true });
    }
  }

  async remove(spaceId: string, connectionId: string, retire: (id: string) => Promise<void>) {
    const connection = await this.prisma.meetingConnection.findFirst({
      where: { id: connectionId, spaceId, disconnecting: true },
      select: { id: true },
    });
    if (!connection) return;
    const sessions = await this.prisma.meetingSession.findMany({
      where: {
        connectionId,
        spaceId,
        OR: [{ closedAt: null }, { recordingId: { not: null } }, { status: "processing" }],
      },
      select: { id: true },
    });
    const results = await Promise.allSettled(sessions.map(({ id }) => retire(id)));
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
    await this.prisma.meetingConnection.deleteMany({
      where: { id: connectionId, spaceId, disconnecting: true },
    });
  }

  async retire(row: Session, provider: MeetingProvider, signal: AbortSignal) {
    if (row.recordingId) await provider.deleteRecording(row.recordingId, signal);
    if (row.status !== "ready" && (!row.closedAt || row.status === "processing")) {
      await this.stopParticipant(row, provider, signal);
    }
    await this.prisma.meetingSession.updateMany({
      where: { id: row.id, connectionId: row.connectionId, spaceId: row.spaceId },
      data:
        row.status === "ready"
          ? { recordingId: null }
          : {
              status: "ended",
              closedAt: row.closedAt ?? new Date(),
              meetingUrl: null,
              activeKey: null,
              recordingId: null,
              error: null,
            },
    });
  }

  private async stopParticipant(row: Session, provider: MeetingProvider, signal: AbortSignal) {
    const current = row.externalId
      ? await provider.get(row.externalId, signal)
      : row.requestedAt
        ? await provider.find(row.id, signal)
        : null;
    if (!current) {
      if (!row.externalId && row.requestedAt && row.expiresAt.getTime() > Date.now()) {
        throw new RetryJobLaterError(RETIRE_CHECK_MS);
      }
      return;
    }
    if (current.recordingId) {
      if (current.recordingId !== row.recordingId)
        await provider.deleteRecording(current.recordingId, signal);
      return;
    }
    if (current.status === "processing") {
      if ((row.closedAt ?? row.expiresAt).getTime() + RECORDING_GRACE_MS > Date.now()) {
        throw new RetryJobLaterError(RETIRE_CHECK_MS);
      }
      return;
    }
    if (
      (current.status && hasLeftMeeting(current.status)) ||
      (current.status === "failed" && (current.error === "join" || current.error === "admission"))
    )
      return;
    await this.prisma.meetingSession.updateMany({
      where: { id: row.id, spaceId: row.spaceId, closedAt: null },
      data: { status: "leaving" },
    });
    const left = await provider.leave(current.externalId, signal, {
      scheduled: !current.status,
    });
    if (!left || left.status === "processing") throw new RetryJobLaterError(RETIRE_CHECK_MS);
  }

  async requireOwner(db: Prisma.TransactionClient, actor: Actor) {
    if (!(await this.isOwner(db, actor))) {
      throw new ClientError("FORBIDDEN", "Only a Space owner can change the meeting connection.");
    }
  }

  private async isOwner(db: Prisma.TransactionClient, actor: Actor) {
    return Boolean(
      await db.spaceMember.findFirst({
        where: {
          spaceId: actor.spaceId,
          userId: actor.userId,
          role: "owner",
          space: { deletingAt: null, pausedAt: null },
          member: { user: { deactivatedAt: null } },
        },
        select: { id: true },
      }),
    );
  }

  private alreadyConnected() {
    return new ClientError("CONFLICT", "This Space already has a meeting connection.");
  }

  private recordId(spaceId: string, id: string) {
    return `meeting-connection:${spaceId}:${id}`;
  }
}
