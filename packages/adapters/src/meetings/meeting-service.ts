import { createHash, randomUUID } from "node:crypto";
import type {
  BackgroundJob,
  BackgroundJobPayloads,
  JobPublisher,
  MeetingJoinRequest,
  MeetingObservation,
  MeetingProvider,
} from "@rakazo/adapter-kit";
import { MeetingJoinRejected, RetryJobLaterError } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import {
  hasLeftMeeting,
  MEETING_LEFT_STATUSES,
  MeetingPlatformSchema,
  MeetingStatusSchema,
} from "@rakazo/contracts";
import { ClientError, deadlineSignal } from "@rakazo/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import { LeaseHeldError, runAsSystem, runAsSystemInTransaction, withLease } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import {
  countSpaceMeetingsForDay,
  countSpaceMeetingsInPastDay,
  keepDeletedBotMeetingsCounted,
  MEETING_DAILY_LIMIT,
} from "./meeting-allowance.js";
import type { MeetingConnections } from "./meeting-connections.js";
import { isMeetingKeyInvalid } from "./meeting-connections.js";
import { parseMeetingUrl } from "./meeting-link.js";
import { meetingErrors, nextObservation } from "./meeting-observation.js";
import {
  meetingTranscriptArtifact,
  readMeetingAttendance,
  readMeetingTurns,
} from "./meeting-transcript.js";

const MINUTE = 60_000;
const WORK_TIMEOUT = 25_000;
const BACKUP_AFTER = WORK_TIMEOUT + 5_000;
/** Well inside WORK_TIMEOUT, so waiting on attendance never costs the transcript. */
export const ATTENDANCE_DEADLINE = 8_000;
export const MEETING_SESSION_DURATION = 2 * 60 * MINUTE + 5 * MINUTE;
const TRANSCRIPT_DEADLINE = 15 * MINUTE;
const SHUTDOWN_GRACE = 5 * MINUTE;

type Work = BackgroundJobPayloads["meeting.work"];
type JobAction = Work["action"];
type Job = Extract<BackgroundJob, { name: "meeting.work" | "meeting.connection-work" }>;
type SessionScope = { id: string; connectionId?: string | null; spaceId?: string };
type Session = Awaited<ReturnType<PrismaClient["meetingSession"]["findUniqueOrThrow"]>>;

const SESSION_ACTIONS = [
  "join",
  "leave",
  "expire",
  "reconcile",
  "transcript",
  "transcript-check",
  "cleanup",
  "shutdown",
] as const satisfies readonly JobAction[];

function workJob(scope: SessionScope, action: JobAction, availableAt = new Date()): Job {
  const { id: sessionId, connectionId, spaceId } = scope;
  return {
    // A worker from the previous release only handles deployment meetings.
    name: connectionId ? "meeting.connection-work" : "meeting.work",
    payload: { sessionId, action, ...(connectionId && { connectionId, spaceId }) },
    availableAt,
    replaceKey: workKey(sessionId, action),
    queueName: `meeting:${sessionId}`,
  };
}

function workKey(sessionId: string, action: JobAction) {
  return `meeting:${sessionId}:${action}`;
}

export class MeetingService {
  private readonly providerId: string | undefined;

  constructor(
    private readonly deps: {
      prisma: PrismaClient;
      provider?: MeetingProvider;
      connections?: MeetingConnections;
      calendarAvailable?: boolean;
      jobs: JobPublisher;
      events: ThreadEvents;
      spaceIds?: ReadonlySet<string>;
      buildJoin?: (input: MeetingJoinRequest) => Promise<MeetingJoinRequest> | MeetingJoinRequest;
    },
  ) {
    this.providerId = deps.provider?.describe().id;
  }

  enabled(spaceId: string) {
    return Boolean(this.deps.provider) && (this.deps.spaceIds?.has(spaceId) ?? true);
  }

  async visible(actor: Actor, botId?: string) {
    if (this.deps.connections || this.enabled(actor.spaceId)) return true;
    return Boolean(
      await this.deps.prisma.meetingSession.findFirst({
        where: { spaceId: actor.spaceId, userId: actor.userId, botId, status: "ready" },
        select: { id: true },
      }),
    );
  }

  private provider(): MeetingProvider {
    if (!this.deps.provider) {
      throw new ClientError("SERVICE_UNAVAILABLE", "The meeting provider is unavailable.");
    }
    return this.deps.provider;
  }

  async list(actor: Actor, botId: string) {
    await this.bot(actor, botId);
    const rows = await this.deps.prisma.meetingSession.findMany({
      where: {
        spaceId: actor.spaceId,
        userId: actor.userId,
        botId,
        // Upcoming calendar reservations have their own view. Show only calls the
        // provider has started reporting, so skipping a reservation adds no history.
        OR: [{ scheduledFor: null }, { receivedAt: { not: null }, status: { not: "scheduled" } }],
      },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
    const current = await this.deps.connections?.read(actor.spaceId);
    const enabled = Boolean(current && !current.disconnecting) || this.enabled(actor.spaceId);
    return {
      enabled,
      calendarAvailable: Boolean(this.deps.calendarAvailable && this.enabled(actor.spaceId)),
      connection: await this.deps.connections?.status(actor, current ?? null),
      setupRequired: enabled
        ? undefined
        : this.deps.provider
          ? ("space" as const)
          : ("provider" as const),
      meetings: rows.map((row) => ({
        id: row.id,
        platform: MeetingPlatformSchema.parse(row.platform),
        status: MeetingStatusSchema.parse(row.status),
        createdAt: row.createdAt.getTime(),
        transcriptAvailable: row.status === "ready",
        error: row.error ?? undefined,
      })),
    };
  }

  async connect(actor: Actor, apiKey: string, region: string, signal?: AbortSignal) {
    const { connections } = this.deps;
    if (!connections) throw new ClientError("NOT_FOUND", "Meeting connections are unavailable.");
    await connections.connect(actor, apiKey, region, deadlineSignal(WORK_TIMEOUT, signal));
    await this.notify(actor.spaceId);
  }

  async disconnect(actor: Actor) {
    const { connections, prisma, jobs } = this.deps;
    if (!connections) throw new ClientError("NOT_FOUND", "Meeting connections are unavailable.");
    await connections.requireOwner(prisma, actor);
    const scope = await prisma.$transaction(async (tx) => {
      const current = await connections.lock(tx, actor.spaceId);
      await connections.requireOwner(tx, actor);
      if (!current) return;
      const scope = { id: current.id, connectionId: current.id, spaceId: actor.spaceId };
      await runAsSystemInTransaction(tx, "disconnect Space meeting key", async () => {
        await tx.meetingConnection.update({
          where: { id: current.id, spaceId: actor.spaceId },
          data: { disconnecting: true },
          select: { id: true },
        });
        await tx.meetingSession.updateMany({
          where: {
            connectionId: current.id,
            spaceId: actor.spaceId,
            closedAt: null,
            status: { in: ["joining", "waiting", "joined"] },
          },
          data: { status: "leaving" },
        });
      });
      await jobs.enqueueIn(tx, workJob(scope, "disconnect", new Date(Date.now() + BACKUP_AFTER)));
      return scope;
    });
    if (!scope) return;
    await this.notify(actor.spaceId);
    await this.attempt(scope, "disconnect");
  }

  async join(actor: Actor, botId: string, input: string, shareTranscript = false) {
    const bot = await this.bot(actor, botId);
    const meeting = parseMeetingUrl(input);
    const { prisma, jobs } = this.deps;
    const activeKey = createHash("sha256")
      .update(JSON.stringify([actor.spaceId, bot.id, meeting.platform, meeting.key]))
      .digest("hex");
    // Serialize just admission bookkeeping for this Space. The lease ends before the provider call.
    const session = await withLease(
      prisma,
      `meeting-admission:${actor.spaceId}`,
      { ttlMs: 15_000 },
      async () =>
        prisma.$transaction(async (tx) => {
          const current = await this.deps.connections?.lock(tx, actor.spaceId);
          const connectionId = current && !current.disconnecting ? current.id : null;
          const descriptor = connectionId
            ? this.deps.connections?.adapter.describe()
            : this.enabled(actor.spaceId)
              ? this.deps.provider?.describe()
              : undefined;
          if (!descriptor) {
            throw new ClientError("FORBIDDEN", "Meetings are unavailable in this Space.");
          }
          if (!descriptor.capabilities.platforms.includes(meeting.platform)) {
            throw new ClientError("BAD_REQUEST", "This meeting platform is unavailable.");
          }
          const now = new Date();
          const atLimit = await runAsSystemInTransaction(
            tx,
            "count meetings against Space allowance",
            async () =>
              (await countSpaceMeetingsForDay(tx, actor.spaceId, now)) >= MEETING_DAILY_LIMIT ||
              (await countSpaceMeetingsInPastDay(tx, actor.spaceId, now)) >= MEETING_DAILY_LIMIT,
          );
          if (atLimit) {
            throw new ClientError(
              "TOO_MANY_REQUESTS",
              "This Space reached its daily meeting limit.",
            );
          }
          const id = randomUUID();
          const expiresAt = new Date(Date.now() + MEETING_SESSION_DURATION);
          await tx.meetingSession.create({
            data: {
              id,
              spaceId: actor.spaceId,
              userId: actor.userId,
              botId,
              platform: meeting.platform,
              provider: descriptor.id,
              connectionId,
              meetingUrl: meeting.url,
              shareTranscript,
              status: "joining",
              activeKey,
              expiresAt,
            },
          });
          const scope = { id, connectionId, spaceId: actor.spaceId };
          await jobs.enqueueIn(tx, workJob(scope, "join", new Date(Date.now() + BACKUP_AFTER)));
          await jobs.enqueueIn(tx, workJob(scope, "expire", expiresAt));
          if (connectionId) {
            await jobs.enqueueIn(
              tx,
              workJob(scope, "shutdown", new Date(expiresAt.getTime() + SHUTDOWN_GRACE)),
            );
          }
          return scope;
        }),
    ).catch((error: unknown) => {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "P2002"
      ) {
        throw new ClientError("CONFLICT", "This bot has already been sent to that meeting.");
      }
      if (error instanceof LeaseHeldError) {
        throw new ClientError("CONFLICT", "A meeting is already being started. Try again.");
      }
      throw error;
    });
    await this.notify(actor.spaceId);
    await this.attempt(session, "join");
  }

  async leave(actor: Actor, sessionId: string) {
    const row = await this.session(actor, sessionId);
    if (row.closedAt || hasLeftMeeting(row.status)) return;
    if (!row.connectionId && row.provider !== this.providerId) {
      throw new ClientError("SERVICE_UNAVAILABLE", "Remove the bot from the meeting directly.");
    }
    const leave = await this.deps.prisma.$transaction((tx) => this.prepareLeave(tx, sessionId));
    await this.notify(actor.spaceId);
    await leave?.();
  }

  async prepareLeave(tx: Prisma.TransactionClient, sessionId: string) {
    const [row] = await tx.meetingSession.updateManyAndReturn({
      select: { id: true, connectionId: true, spaceId: true },
      where: {
        id: sessionId,
        closedAt: null,
        status: { notIn: [...MEETING_LEFT_STATUSES] },
      },
      data: { status: "leaving" },
    });
    if (!row) return;
    await this.deps.jobs.enqueueIn(tx, workJob(row, "leave", new Date(Date.now() + BACKUP_AFTER)));
    return () => this.attempt(row, "leave");
  }

  async transcript(actor: Actor, sessionId: string) {
    const row = await this.session(actor, sessionId, true);
    if (row.status !== "ready" || row.transcript === null) {
      throw new ClientError("NOT_FOUND", "The meeting transcript is unavailable.");
    }
    const attendance = readMeetingAttendance(row.id, row.attendees);
    return {
      botId: row.botId,
      turns: readMeetingTurns(row.id, row.transcript),
      ...(attendance && {
        attendees: attendance.attendees,
        attendeesComplete: attendance.complete,
      }),
      artifactAvailable:
        row.shareTranscript &&
        Boolean(
          await this.deps.prisma.artifact.findUnique({
            where: { meetingSessionId: row.id },
            select: { id: true },
          }),
        ),
    };
  }

  async shareTranscript(actor: Actor, sessionId: string) {
    const row = await this.session(actor, sessionId, true);
    if (row.status !== "ready" || row.transcript === null)
      throw new ClientError("NOT_FOUND", "The meeting transcript is unavailable.");
    const artifact = meetingTranscriptArtifact(row, readMeetingTurns(row.id, row.transcript));
    const artifactAdded = await this.deps.prisma.$transaction(async (tx) => {
      const { count } = await tx.meetingSession.updateMany({
        where: { id: row.id, userId: actor.userId, spaceId: actor.spaceId, status: "ready" },
        data: { shareTranscript: true },
      });
      if (!count) return false;
      const saved = await tx.artifact.createMany({ data: artifact, skipDuplicates: true });
      return saved.count > 0;
    });
    await this.notify(row.spaceId, artifactAdded);
  }

  async deleteTranscript(actor: Actor, sessionId: string) {
    const row = await this.session(actor, sessionId);
    if (row.status !== "ready") return;
    const artifactDeleted = await this.deps.prisma.$transaction(async (tx) => {
      const { count } = await tx.meetingSession.updateMany({
        where: { id: sessionId, status: "ready" },
        data: { transcript: null, attendees: null, status: "ended" },
      });
      if (!count) return false;
      const deleted = await tx.artifact.deleteMany({
        where: { spaceId: row.spaceId, meetingSessionId: row.id },
      });
      if (row.recordingId)
        await this.deps.jobs.enqueueIn(
          tx,
          workJob(row, "cleanup", new Date(Date.now() + BACKUP_AFTER)),
        );
      return deleted.count > 0;
    });
    await this.notify(actor.spaceId, artifactDeleted);
    if (row.recordingId && (row.connectionId || row.provider === this.providerId))
      await this.attempt(row, "cleanup");
  }

  parseWebhook(body: string, headers: Headers) {
    return this.provider().verifyWebhook(body, headers);
  }

  async accept(observation: MeetingObservation) {
    const { prisma } = this.deps;
    const providerId = this.provider().describe().id;
    const row = await runAsSystem("resolve signed meeting webhook", async () => {
      const known = await prisma.meetingSession.findUnique({
        where: {
          provider_externalId: { provider: providerId, externalId: observation.externalId },
        },
      });
      if (known) return known.connectionId ? null : known;
      if (!observation.sessionId) return null;
      return prisma.meetingSession.findFirst({
        where: {
          id: observation.sessionId,
          connectionId: null,
          provider: this.providerId,
          externalId: null,
          OR: [
            { status: { in: ["scheduled", "joining", "waiting", "leaving"] } },
            { status: "failed", requestedAt: { not: null } },
          ],
        },
      });
    });
    if (!row) return;
    const actions = await this.observe(row.id, observation);
    if (!row.closedAt && !(await this.member(row))) {
      await this.stopForDepartedMember(row);
    }
    for (const action of actions) void this.attempt(row, action);
  }

  async stopForDepartedMember(owner: Pick<Actor, "spaceId" | "userId">) {
    if (!this.providerId && !this.deps.connections) return;
    const { prisma, jobs } = this.deps;
    const ids = await runAsSystem("stop meetings for a departed Space member", () =>
      prisma.$transaction(async (tx) => {
        const rows = await tx.meetingSession.updateManyAndReturn({
          where: {
            spaceId: owner.spaceId,
            userId: owner.userId,
            OR: [
              { connectionId: { not: null } },
              ...(this.providerId ? [{ provider: this.providerId, connectionId: null }] : []),
            ],
            closedAt: null,
            status: { in: ["joining", "waiting", "joined", "leaving"] },
          },
          data: { status: "leaving" },
          select: { id: true, connectionId: true, spaceId: true },
        });
        await jobs.enqueueManyIn(
          tx,
          rows.map((row) => workJob(row, "leave", new Date(Date.now() + BACKUP_AFTER))),
        );
        return rows;
      }),
    );
    if (ids.length) await this.notify(owner.spaceId);
    for (const row of ids) void this.attempt(row, "leave");
  }

  async recordBotRetirements(
    tx: Prisma.TransactionClient,
    bot: { spaceId: string; id: string },
  ): Promise<Job[]> {
    await keepDeletedBotMeetingsCounted(tx, bot);
    if (!this.providerId && !this.deps.connections) return [];
    const sessions = await runAsSystemInTransaction(
      tx,
      "find provider sessions for deleted bot",
      () =>
        tx.meetingSession.findMany({
          where: {
            botId: bot.id,
            spaceId: bot.spaceId,
            AND: [
              {
                OR: [
                  { connectionId: { not: null } },
                  ...(this.providerId ? [{ provider: this.providerId, connectionId: null }] : []),
                ],
              },
            ],
            OR: [
              { externalId: { not: null }, closedAt: null },
              { recordingId: { not: null } },
              { scheduledFor: { not: null }, closedAt: null },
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
            scheduledFor: true,
          },
        }),
    );
    const retirements = sessions.map((row) => {
      const job = workJob(row, "expire", new Date(Date.now() + BACKUP_AFTER));
      job.payload.detached = {
        scheduled: !!row.scheduledFor && !row.closedAt,
        provider: row.provider,
        externalId: row.closedAt ? undefined : (row.externalId ?? undefined),
        recordingId: row.recordingId ?? undefined,
      };
      return job;
    });
    if (retirements.length) await this.deps.jobs.enqueueManyIn(tx, retirements);
    return retirements;
  }

  async retireDeletedBotSessions(jobs: readonly Job[]) {
    await Promise.all(
      jobs.map(async (job) => {
        await bestEffort(
          "retire deleted bot meeting",
          (async () => {
            await this.work(job.payload);
            // A create with a lost response can become visible after the first lookup.
            // Keep the delayed backup for a second check when deletion had no provider ID.
            if (job.payload.detached?.scheduled && !job.payload.detached.externalId) return;
            await this.deps.jobs.cancel(job.replaceKey!);
          })(),
        );
      }),
    );
  }

  async work(payload: Work) {
    const { prisma, connections } = this.deps;
    if (payload.connectionId && !payload.spaceId) return;
    if (!payload.connectionId && !this.deps.provider) throw new RetryJobLaterError(MINUTE);
    if (payload.action === "disconnect") {
      const { connectionId, spaceId } = payload;
      if (!spaceId || !connectionId || !connections) return;
      await runAsSystem("retire Space meetings", () =>
        connections.remove(spaceId, connectionId, async (id) => {
          await this.work({ sessionId: id, action: "retire", spaceId, connectionId });
        }),
      );
      await this.notify(spaceId);
      return;
    }
    return runAsSystem("perform meeting recovery work", () =>
      withLease(
        prisma,
        `meeting-work:${payload.sessionId}`,
        { ttlMs: 60_000, signal: AbortSignal.timeout(WORK_TIMEOUT) },
        async ({ signal }) => {
          const row = await prisma.meetingSession.findFirst({
            where: {
              id: payload.sessionId,
              connectionId: payload.connectionId ?? null,
              ...(payload.connectionId
                ? { spaceId: payload.spaceId }
                : { provider: this.providerId }),
            },
            omit: { meetingUrl: false },
          });
          if (!row) {
            const retired = payload.detached;
            const provider =
              payload.connectionId && payload.spaceId && retired
                ? (
                    await this.deps.connections?.open(
                      payload.spaceId,
                      payload.connectionId,
                      retired.provider,
                      signal,
                    )
                  )?.provider
                : !payload.connectionId && retired?.provider === this.providerId
                  ? this.deps.provider
                  : undefined;
            if (retired && provider) {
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
                  (current?.status === "failed" &&
                    (current.error === "join" || current.error === "admission"));
                if (current && !alreadyLeft) {
                  await provider.leave(current.externalId, signal, {
                    scheduled: !!retired.scheduled,
                  });
                }
                if (current?.recordingId)
                  await provider.deleteRecording(current.recordingId, signal);
              }
              if (retired.recordingId) await provider.deleteRecording(retired.recordingId, signal);
            }
            return;
          }
          if (!row.connectionId) {
            return this.workSession(row, this.provider(), payload.action, signal);
          }
          if (
            row.closedAt &&
            ["meeting_key_invalid", "meeting_shutdown_unconfirmed"].includes(row.error ?? "")
          )
            return;
          const untilShutdown = row.expiresAt.getTime() + SHUTDOWN_GRACE - Date.now();
          if (!row.closedAt && untilShutdown <= 0) {
            await this.finishCustomerWork(row, "meeting_shutdown_unconfirmed");
            return;
          }
          if (payload.action === "shutdown") {
            if (!row.closedAt) throw new RetryJobLaterError(untilShutdown, { held: true });
            return;
          }
          try {
            const customer = await connections?.open(
              row.spaceId,
              row.connectionId,
              row.provider,
              signal,
            );
            if (!customer) return;
            if (customer.disconnecting || payload.action === "retire") {
              await connections?.retire(row, customer.provider, signal);
              await this.deps.jobs.cancel(workKey(row.id, "shutdown"));
              await this.notify(row.spaceId);
              return;
            }
            return await this.workSession(row, customer.provider, payload.action, signal);
          } catch (error) {
            if (!isMeetingKeyInvalid(error)) throw error;
            await this.finishCustomerWork(row, "meeting_key_invalid");
          }
        },
      ),
    );
  }

  private async workSession(
    row: Session,
    provider: MeetingProvider,
    action: JobAction,
    signal: AbortSignal,
  ) {
    switch (action) {
      case "join":
        return this.dispatch(row, provider, signal);
      case "leave":
      case "expire":
        await this.remove(row, provider, signal);
        break;
      case "reconcile":
        await this.reconcile(row, provider, signal);
        break;
      case "transcript":
      case "transcript-check":
        await this.importTranscript(row, provider, signal, action === "transcript-check");
        break;
      case "cleanup":
        await this.cleanupRecording(row, provider, signal);
        break;
    }
  }

  private async finishCustomerWork(
    row: Session,
    error: "meeting_key_invalid" | "meeting_shutdown_unconfirmed",
  ) {
    const { prisma, jobs } = this.deps;
    const changed = await prisma.$transaction(async (tx) => {
      // The current action may have moved the row to leaving, processing or ready.
      // The per-session lease still owns the work and the latest state.
      const current = await tx.meetingSession.findFirst({
        where: { id: row.id, spaceId: row.spaceId, connectionId: row.connectionId },
        select: { status: true, closedAt: true },
      });
      if (!current) return false;
      const { count } = await tx.meetingSession.updateMany({
        where: { id: row.id, spaceId: row.spaceId, connectionId: row.connectionId },
        data: {
          status: current.status === "ready" ? "ready" : "failed",
          closedAt: current.closedAt ?? new Date(),
          activeKey: null,
          meetingUrl: null,
          ...(error === "meeting_key_invalid" && { recordingId: null }),
          error,
        },
      });
      for (const action of SESSION_ACTIONS) await jobs.cancelIn(tx, workKey(row.id, action));
      return count > 0;
    });
    if (changed) await this.notify(row.spaceId);
  }

  private async dispatch(row: Session, provider: MeetingProvider, signal: AbortSignal) {
    const { prisma, jobs } = this.deps;
    if (row.externalId || row.closedAt || row.status !== "joining") return;
    if (row.expiresAt.getTime() <= Date.now()) {
      await this.finish(row, "failed", meetingErrors.join);
      return;
    }
    if (row.requestedAt) {
      // The provider may have accepted a request whose response we lost. Never create a second bot.
      const recovered = await provider.find(row.id, signal);
      if (!recovered) throw new Error("Waiting to reconcile the meeting join");
      await this.observe(row.id, recovered);
      return;
    }
    const bot = await prisma.bot.findFirst({
      where: { id: row.botId, spaceId: row.spaceId, archivedAt: null },
      select: { name: true },
    });
    if (!row.meetingUrl || !bot || !(await this.member(row))) {
      await this.finish(row, "failed", meetingErrors.join);
      return;
    }
    const input: MeetingJoinRequest = {
      sessionId: row.id,
      meetingUrl: row.meetingUrl,
      platform: MeetingPlatformSchema.parse(row.platform),
      botName: meetingBotName(bot.name),
      expiresAt: row.expiresAt,
    };
    const { count } = await prisma.meetingSession.updateMany({
      // The per-session lease owns dispatch. Save when the create was sent so recovery knows
      // a missing response could already have created a participant.
      where: { id: row.id, externalId: null, status: "joining" },
      data: { requestedAt: new Date() },
    });
    if (!count) return;
    try {
      const request =
        this.deps.buildJoin && !row.connectionId ? await this.deps.buildJoin(input) : input;
      const observation = await provider.join(request, signal);
      await this.observe(row.id, observation);
      // The bot record can be deleted while a vendor request is in flight.
      if (!(await prisma.meetingSession.count({ where: { id: row.id } }))) {
        const cleanup = workJob(row, "expire", new Date(Date.now() + BACKUP_AFTER));
        cleanup.payload.detached = { provider: row.provider, externalId: observation.externalId };
        await jobs.enqueue(cleanup);
        await provider.leave(observation.externalId, signal);
        await jobs.cancel(workKey(row.id, "expire"));
      }
    } catch (error) {
      if (
        !(error instanceof MeetingJoinRejected) ||
        (row.connectionId && isMeetingKeyInvalid(error))
      ) {
        throw error;
      }
      if (error.retryAfterMs === undefined) {
        await this.finish(row, "failed", error.reason ?? meetingErrors.join);
      } else {
        await prisma.$transaction(async (tx) => {
          await tx.meetingSession.updateMany({
            where: { id: row.id, externalId: null, status: "joining" },
            data: { requestedAt: null, ...(row.connectionId && { error: "meeting_rate_limited" }) },
          });
          await jobs.enqueueIn(
            tx,
            workJob(row, "join", new Date(Date.now() + error.retryAfterMs!)),
          );
        });
        if (row.connectionId) await this.notify(row.spaceId);
        return "rescheduled";
      }
    }
  }

  private async remove(
    row: Session,
    provider: MeetingProvider,
    signal: AbortSignal,
    admissionTimedOut = false,
  ) {
    const { prisma, jobs } = this.deps;
    if (row.closedAt) return;
    if (!row.externalId) {
      const recovered = row.requestedAt ? await provider.find(row.id, signal) : null;
      if (recovered) {
        await this.observe(row.id, recovered);
        await this.remove({ ...row, externalId: recovered.externalId }, provider, signal);
        return;
      }
      if (row.requestedAt && row.expiresAt.getTime() > Date.now()) {
        throw new Error("Waiting to reconcile the meeting before removing it");
      }
      await this.finish(row, row.status === "leaving" ? "ended" : "failed");
      return;
    }
    await prisma.meetingSession.updateMany({
      where: {
        id: row.id,
        closedAt: null,
        status: { notIn: ["failed", ...MEETING_LEFT_STATUSES] },
      },
      data: { status: "leaving" },
    });
    const result = await provider.leave(row.externalId, signal, {
      scheduled:
        admissionTimedOut || Boolean((row.scheduledFor || row.connectionId) && !row.receivedAt),
    });
    if (result) {
      const observation =
        admissionTimedOut && result.status === "ended"
          ? { ...result, status: "failed" as const, error: "join" as const }
          : result;
      const actions = await this.observe(row.id, observation);
      // The transaction has already written the backup for any next step.
      for (const action of actions) {
        if (action === "transcript") {
          const updated = await prisma.meetingSession.findUniqueOrThrow({ where: { id: row.id } });
          await this.importTranscript(updated, provider, signal);
          await jobs.cancel(workKey(row.id, action));
        }
      }
    } else {
      await jobs.enqueue(workJob(row, "reconcile", new Date(Date.now() + BACKUP_AFTER)));
    }
    await this.notify(row.spaceId);
  }

  private async reconcile(row: Session, provider: MeetingProvider, signal: AbortSignal) {
    if (!row.externalId || ["ready", "ended"].includes(row.status)) return;
    if (row.connectionId && row.status === "failed") return;
    if (!row.connectionId && row.status === "joined") return;
    const current = await provider.get(row.externalId, signal);
    if (!current) {
      await this.finish(row, "ended");
      return;
    }
    if (
      row.connectionId &&
      row.closedAt &&
      row.status === "processing" &&
      !current.recordingId &&
      row.closedAt.getTime() + TRANSCRIPT_DEADLINE <= Date.now()
    ) {
      await this.finish(row, "failed", meetingErrors.capture);
      return;
    }
    if (
      row.connectionId &&
      !row.closedAt &&
      (!current.status || current.status === "joining" || current.status === "waiting") &&
      row.createdAt.getTime() + 5 * MINUTE <= Date.now()
    ) {
      await this.remove(row, provider, signal, true);
      return;
    }
    const actions = await this.observe(row.id, current);
    if (row.connectionId && actions.includes("transcript")) {
      const updated = await this.deps.prisma.meetingSession.findUniqueOrThrow({
        where: { id: row.id },
      });
      await this.importTranscript(updated, provider, signal);
      await this.deps.jobs.cancel(workKey(row.id, "transcript"));
    }
  }

  private async importTranscript(
    row: Session,
    provider: MeetingProvider,
    signal: AbortSignal,
    deadline = false,
  ) {
    const { prisma, jobs } = this.deps;
    if (!row.recordingId || row.status !== "processing") return;
    if (!(await this.member(row))) {
      await provider.deleteRecording(row.recordingId, signal);
      await this.finish(row, "ended");
      return;
    }
    const artifact = await ((deadline || row.connectionId) && row.transcriptId
      ? provider
          .transcriptReady(row.transcriptId, signal)
          .then((ready) => ({ id: row.transcriptId!, ready }))
      : provider.requestTranscript(row.recordingId, signal)
    ).catch(async (error: unknown) => {
      if (row.connectionId && isMeetingKeyInvalid(error)) throw error;
      if (
        !(error instanceof ClientError) ||
        !["meeting_credit_exhausted", "meeting_key_invalid"].includes(error.code)
      ) {
        throw error;
      }
      await this.finish(row, "failed", error.code);
      return null;
    });
    if (!artifact) return;
    if (!artifact.ready) {
      if (
        deadline &&
        (!row.connectionId ||
          (row.closedAt ?? row.expiresAt).getTime() + TRANSCRIPT_DEADLINE <= Date.now())
      ) {
        await this.finish(row, "failed", meetingErrors.transcript);
        return;
      }
      await prisma.$transaction(async (tx) => {
        const { count } = await tx.meetingSession.updateMany({
          where: { id: row.id, status: "processing", transcriptId: null },
          data: { transcriptId: artifact.id },
        });
        if (count || row.connectionId) {
          await jobs.enqueueIn(
            tx,
            workJob(
              row,
              "transcript-check",
              new Date(Date.now() + (row.connectionId ? BACKUP_AFTER : TRANSCRIPT_DEADLINE)),
            ),
          );
        }
      });
      return;
    }
    const bot = await prisma.bot.findUnique({ where: { id: row.botId }, select: { name: true } });
    const turns = await provider.downloadTranscript(artifact.id, signal, { selfName: bot?.name });
    // A transcript without attendees beats none, so a failed or slow attendee read only leaves
    // them out; only the import's own signal fails the import.
    const attendance = provider.describe().capabilities.attendees
      ? await provider
          .downloadAttendees?.(row.recordingId, deadlineSignal(ATTENDANCE_DEADLINE, signal), {
            selfName: bot ? meetingBotName(bot.name) : undefined,
          })
          .catch((error: unknown) => {
            if (row.connectionId && isMeetingKeyInvalid(error)) throw error;
            return bestEffort("read meeting attendees", Promise.reject(error));
          })
      : undefined;
    signal.throwIfAborted();
    const artifactAdded = await prisma.$transaction(async (tx) => {
      if (row.connectionId) {
        const current = await this.deps.connections?.lock(tx, row.spaceId);
        if (current?.id !== row.connectionId || current.disconnecting) return false;
      }
      const [saved] = await tx.meetingSession.updateManyAndReturn({
        select: { shareTranscript: true },
        where: { id: row.id, status: "processing", recordingId: row.recordingId },
        data: {
          status: "ready",
          transcript: JSON.stringify(turns),
          attendees: attendance ? JSON.stringify(attendance) : null,
          transcriptId: artifact.id,
          error: null,
        },
      });
      if (saved) {
        if (saved.shareTranscript) {
          await tx.artifact.create({ data: meetingTranscriptArtifact(row, turns) });
        }
        const cleanup = workJob(row, "cleanup", new Date(Date.now() + BACKUP_AFTER));
        cleanup.payload.detached = { provider: row.provider, recordingId: row.recordingId! };
        await jobs.enqueueIn(tx, cleanup);
      }
      return Boolean(saved?.shareTranscript);
    });
    await this.notify(row.spaceId, artifactAdded);
    await this.cleanupRecording({ ...row, recordingId: row.recordingId }, provider, signal);
    await jobs.cancel(workKey(row.id, "cleanup"));
  }

  private async cleanupRecording(row: Session, provider: MeetingProvider, signal: AbortSignal) {
    if (!row.recordingId) return;
    await provider.deleteRecording(row.recordingId, signal);
    await this.deps.prisma.meetingSession.updateMany({
      where: { id: row.id, recordingId: row.recordingId },
      data: { recordingId: null },
    });
  }

  private async observe(id: string, event: MeetingObservation): Promise<JobAction[]> {
    const { prisma, jobs } = this.deps;
    const actions = await runAsSystem("apply meeting provider observation", () =>
      prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM meeting_sessions WHERE id = ${id} FOR UPDATE`;
        const row = await tx.meetingSession.findUnique({ where: { id } });
        if (
          !row ||
          (!row.connectionId && row.provider !== this.providerId) ||
          (row.externalId && row.externalId !== event.externalId)
        )
          return;
        const stale = row.receivedAt && event.occurredAt < row.receivedAt && !event.recordingId;
        if (stale && !row.connectionId) return;
        const next = stale ? { data: undefined, actions: [] } : nextObservation(row, event);
        const changed = !row.externalId || Boolean(next.data);
        if (changed) {
          await tx.meetingSession.update({
            where: { id },
            data: { externalId: event.externalId, meetingUrl: null, ...next.data },
          });
        }
        if (row.connectionId) {
          if (!row.closedAt && next.data?.closedAt)
            await jobs.cancelIn(tx, workKey(id, "shutdown"));
          const state = next.data?.status ?? row.status;
          if (
            !event.recordingId &&
            typeof state === "string" &&
            ["joining", "waiting", "joined", "leaving", "processing"].includes(state)
          ) {
            const wait = state === "joined" ? MINUTE : BACKUP_AFTER;
            await jobs.enqueueIn(tx, workJob(row, "reconcile", new Date(Date.now() + wait)));
          }
        } else if (
          (!row.externalId &&
            (!event.status || event.status === "joining" || event.status === "waiting")) ||
          (!row.closedAt && event.status === "processing" && !event.recordingId)
        ) {
          const wait = event.status === "processing" ? 2 * MINUTE : 4 * MINUTE;
          await jobs.enqueueIn(tx, workJob(row, "reconcile", new Date(Date.now() + wait)));
        }
        if (!row.externalId && !row.closedAt) {
          const expiry = workJob(row, "expire", row.expiresAt);
          expiry.payload.detached = { provider: row.provider, externalId: event.externalId };
          await jobs.enqueueIn(tx, expiry);
        }
        for (const action of next.actions) {
          await jobs.enqueueIn(tx, workJob(row, action, new Date(Date.now() + BACKUP_AFTER)));
        }
        return {
          spaceId: row.spaceId,
          actions: next.actions,
          changed: !row.connectionId || changed,
        };
      }),
    );
    if (!actions) return [];
    if (actions.changed) await this.notify(actions.spaceId);
    return actions.actions;
  }

  private async finish(row: Session, status: "ended" | "failed", error?: string) {
    await this.deps.prisma.meetingSession.updateMany({
      where: { id: row.id, status: row.status, closedAt: row.closedAt },
      data: { status, error, closedAt: new Date(), activeKey: null, meetingUrl: null },
    });
    if (row.connectionId) await this.deps.jobs.cancel(workKey(row.id, "shutdown"));
    await this.notify(row.spaceId);
  }

  private async attempt(scope: SessionScope, action: JobAction) {
    const job = workJob(scope, action);
    await bestEffort(
      "start meeting work",
      (async () => {
        const result = await this.work(job.payload);
        if (result !== "rescheduled") await this.deps.jobs.cancel(workKey(scope.id, action));
      })(),
    );
  }

  private async bot(actor: Actor, botId: string) {
    const bot = await this.deps.prisma.bot.findFirst({
      where: { id: botId, spaceId: actor.spaceId, archivedAt: null },
      select: { id: true, name: true },
    });
    if (!bot) throw new ClientError("NOT_FOUND", "Bot not found.");
    return bot;
  }

  private async session(actor: Actor, id: string, includeTranscript = false) {
    const row = await this.deps.prisma.meetingSession.findFirst({
      where: { id, spaceId: actor.spaceId, userId: actor.userId },
      omit: { transcript: !includeTranscript, attendees: !includeTranscript },
    });
    if (!row) throw new ClientError("NOT_FOUND", "Meeting not found.");
    return row;
  }

  private async member(row: Pick<Session, "spaceId" | "userId">) {
    return this.deps.prisma.spaceMember.findFirst({
      where: {
        spaceId: row.spaceId,
        userId: row.userId,
        member: { user: { deactivatedAt: null } },
      },
      select: { id: true },
    });
  }

  private async notify(spaceId: string, artifactsChanged = false) {
    const meetings = this.deps.events.publishSpaceChange?.(spaceId, "meetings");
    if (artifactsChanged) {
      await Promise.all([meetings, this.deps.events.publishSpaceChange?.(spaceId, "artifacts")]);
      return;
    }
    await meetings;
  }
}

/** The name the bot shows in a call, so its own seat can be told apart from the people in it. */
function meetingBotName(name: string) {
  return `${name.slice(0, 88)} · VNBot`;
}
