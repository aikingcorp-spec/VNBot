// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { randomUUID } from "node:crypto";
import type { Actor } from "@rakazo/contracts";
import { createDb, createThreadEvents, runAsSystem, runAsTenant } from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { MeetingEmulator } from "../../providers/meeting/emulator/meeting-emulator.js";
import { recallCustomerConnection } from "../../providers/meeting/recall/enterprise/customer-connection.js";
import { RecallMeetingEmulator } from "../../providers/meeting/recall/recall-meeting-emulator.test-support.js";
import { GraphileJobPublisher } from "../../runs/wakeups/wakeup.js";
import { MeetingService } from "../meeting-service.js";
import { MeetingConnections } from "./meeting-connections.js";

const databaseUrl = process.env.VERIFY_DATABASE === "1" ? process.env.DATABASE_URL : undefined;

async function withMeetingConnections(
  test: (fixture: ReturnType<typeof meetingFixture>) => Promise<void>,
) {
  const fixture = meetingFixture();
  try {
    await test(fixture);
  } finally {
    await fixture.close();
  }
}

function meetingFixture() {
  const { prisma, pool } = createDb(databaseUrl!);
  const jobs = new GraphileJobPublisher(pool);
  const keys = [
    { apiKey: "fake-first-space", region: "us-east-1", botId: randomUUID() },
    { apiKey: "fake-second-space", region: "eu-central-1", botId: randomUUID() },
  ];
  const [firstProvider, secondProvider] = keys.map(
    (credential) => new RecallMeetingEmulator(credential),
  ) as [RecallMeetingEmulator, RecallMeetingEmulator];
  const response =
    vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response> | undefined>();
  const fetcher: typeof fetch = (input, init) => {
    const overridden = response(input, init);
    if (overridden) return overridden;
    const key = new Headers(init?.headers).get("authorization");
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname.endsWith(".amazonaws.com") || url.pathname.startsWith("/api/v1/download/")) {
      return firstProvider.fetch(input, init);
    }
    if (key === `Token ${keys[0]!.apiKey}` && url.hostname === `${keys[0]!.region}.recall.ai`) {
      return firstProvider.fetch(input, init);
    }
    if (key === `Token ${keys[1]!.apiKey}` && url.hostname === `${keys[1]!.region}.recall.ai`) {
      return secondProvider.fetch(input, init);
    }
    return Promise.resolve(new Response(null, { status: 401 }));
  };
  const deployment = new MeetingEmulator();
  const deploymentJoin = vi.spyOn(deployment, "join");
  const service = () =>
    new MeetingService({
      prisma,
      jobs,
      events: createThreadEvents(prisma),
      provider: deployment,
      connections: new MeetingConnections(
        prisma,
        "synthetic-test-encryption-key",
        recallCustomerConnection(fetcher),
      ),
    });
  const meetings = service();
  const orgs: string[] = [];
  const users: string[] = [];
  const meetingUrl = "https://meet.google.com/abc-defg-hij";
  const seed = async (space?: { organizationId: string; spaceId: string }) => {
    const organizationId = space?.organizationId ?? randomUUID();
    const spaceId = space?.spaceId ?? randomUUID();
    const userId = randomUUID();
    const botId = randomUUID();
    const email = `${userId}@meeting.example.test`;
    const actor: Actor = { userId, spaceId, email, isDeploymentOwner: false };
    users.push(userId);
    if (!space) orgs.push(organizationId);
    await runAsSystem("seed meeting connections", async () => {
      const createdAt = new Date();
      const role = space ? "member" : "owner";
      await prisma.user.create({ data: { id: userId, email, name: "Test" } });
      if (!space) {
        await prisma.organization.create({
          data: { id: organizationId, name: "Test", slug: organizationId, createdAt },
        });
        await prisma.space.create({ data: { id: spaceId, organizationId, name: "Test" } });
      }
      await prisma.member.create({
        data: { id: randomUUID(), organizationId, userId, role, createdAt },
      });
      await prisma.spaceMember.create({
        data: { id: randomUUID(), organizationId, spaceId, userId, role, createdAt },
      });
      await prisma.bot.create({
        data: { id: botId, userId, spaceId, color: "ink", name: "Notes" },
      });
    });
    return { actor, organizationId, spaceId, botId };
  };
  const session = (id: string) =>
    runAsSystem("inspect meeting session", () =>
      prisma.meetingSession.findUniqueOrThrow({ where: { id } }),
    );

  const start = ({ actor, botId }: Awaited<ReturnType<typeof seed>>, url = meetingUrl) =>
    runAsTenant(actor, async () => {
      await meetings.join(actor, botId, url, true);
      const list = await meetings.list(actor, botId);
      return list.meetings[0]!.id;
    });

  return {
    prisma,
    pool,
    response,
    keys,
    firstProvider,
    secondProvider,
    deploymentJoin,
    service,
    meetings,
    meetingUrl,
    seed,
    session,
    start,
    async close() {
      await runAsSystem("remove meeting connection fixtures", async () => {
        await prisma.organization.deleteMany({ where: { id: { in: orgs } } });
        await prisma.user.deleteMany({ where: { id: { in: users } } });
      });
      await prisma.$disconnect();
      await pool.end();
    },
  };
}

it.skipIf(!databaseUrl)("isolates Space keys and follows meetings across service restarts", () =>
  withMeetingConnections(
    async ({
      prisma,
      pool,
      keys,
      firstProvider,
      secondProvider,
      deploymentJoin,
      service,
      meetings,
      meetingUrl,
      seed,
      session,
      start,
    }) => {
      const [first, second] = await Promise.all([seed(), seed()]);
      const member = await seed(first);
      await runAsTenant(member.actor, async () => {
        await expect(
          meetings.connect(member.actor, keys[0]!.apiKey, keys[0]!.region),
        ).rejects.toMatchObject({ kind: "FORBIDDEN" });
        await expect(meetings.disconnect(member.actor)).rejects.toMatchObject({
          kind: "FORBIDDEN",
        });
      });
      const outsider = { ...second.actor, spaceId: first.spaceId };
      await runAsTenant(outsider, async () => {
        await expect(
          meetings.connect(outsider, keys[0]!.apiKey, keys[0]!.region),
        ).rejects.toMatchObject({ kind: "FORBIDDEN" });
        await expect(meetings.disconnect(outsider)).rejects.toMatchObject({ kind: "FORBIDDEN" });
      });

      await runAsTenant(first.actor, async () => {
        await meetings.join(first.actor, first.botId, meetingUrl);
        expect(deploymentJoin).toHaveBeenCalledOnce();
        const [row] = (await meetings.list(first.actor, first.botId)).meetings;
        await meetings.leave(first.actor, row!.id);
        await meetings.connect(first.actor, keys[0]!.apiKey, keys[0]!.region);
      });
      await runAsTenant(second.actor, () =>
        meetings.connect(second.actor, keys[1]!.apiKey, keys[1]!.region),
      );
      const status = await runAsTenant(member.actor, () =>
        meetings.list(member.actor, member.botId),
      );
      expect(status.connection).toMatchObject({
        canManage: false,
        current: { region: keys[0]!.region, checkedAt: expect.any(Number) },
      });
      expect(JSON.stringify(status)).not.toContain(keys[0]!.apiKey);
      const stored = await runAsSystem("inspect sealed meeting key", () =>
        prisma.meetingConnection.findUniqueOrThrow({ where: { spaceId: first.spaceId } }),
      );
      expect(stored.keyCiphertext).not.toContain(keys[0]!.apiKey);

      const firstId = await start(member, meetingUrl);
      const secondId = await start(second, meetingUrl);
      expect(deploymentJoin).toHaveBeenCalledOnce();
      expect((await session(firstId)).externalId).toBe(keys[0]!.botId);
      expect((await session(secondId)).externalId).toBe(keys[1]!.botId);

      const firstWork = { sessionId: firstId, connectionId: stored.id, spaceId: first.spaceId };
      const secondWork = {
        sessionId: secondId,
        connectionId: (await session(secondId)).connectionId!,
        spaceId: second.spaceId,
      };
      const worker = service();
      const scheduled = await pool.query(
        "SELECT task_identifier FROM graphile_worker.jobs WHERE key = $1",
        [`meeting:${firstId}:reconcile`],
      );
      expect(scheduled.rows).toEqual([{ task_identifier: "meeting.connection-work" }]);
      firstProvider.botStatus = "in_call_recording";
      await worker.work({ ...firstWork, action: "reconcile" });
      expect((await session(firstId)).status).toBe("joined");
      await runAsSystem("age the unstarted meeting", () =>
        prisma.meetingSession.update({
          where: { id: secondId },
          data: { createdAt: new Date(Date.now() - 6 * 60_000) },
        }),
      );
      await worker.work({ ...secondWork, action: "reconcile" });
      expect((await session(secondId)).status).toBe("failed");

      firstProvider.botStatus = "done";
      firstProvider.recordingReady = true;
      firstProvider.transcriptStatus = "processing";
      await worker.work({ ...firstWork, action: "reconcile" });
      await worker.work({ ...firstWork, action: "reconcile" });
      await worker.work({ ...firstWork, action: "transcript" });
      expect(
        firstProvider.requests.filter(({ path }) => path.endsWith("/create_transcript/")),
      ).toHaveLength(1);
      expect((await session(firstId)).status).toBe("processing");
      firstProvider.transcriptStatus = "done";
      await worker.work({ ...firstWork, action: "transcript-check" });
      await worker.work({ ...firstWork, action: "transcript-check" });
      expect((await session(firstId)).status).toBe("ready");
      expect(
        await runAsSystem("verify one shared transcript", () =>
          prisma.artifact.count({
            where: { meetingSessionId: firstId },
          }),
        ),
      ).toBe(1);

      secondProvider.botStatus = "in_call_recording";
      const activeId = await start(second, "https://meet.google.com/xyz-abcd-efg");
      await worker.work({ ...secondWork, sessionId: activeId, action: "reconcile" });
      await runAsTenant(second.actor, () => meetings.disconnect(second.actor));
      expect(secondProvider.requests.some(({ path }) => path.endsWith("/leave_call/"))).toBe(true);
      secondProvider.botStatus = "done";
      await worker.work({
        ...secondWork,
        sessionId: secondWork.connectionId,
        action: "disconnect",
      });
      expect((await session(activeId)).status).toBe("ended");
      await expect(
        runAsTenant(second.actor, () => meetings.list(second.actor, second.botId)),
      ).resolves.toMatchObject({
        enabled: true,
        connection: { disconnecting: false, current: undefined },
      });
      expect((await session(firstId)).status).toBe("ready");
    },
  ),
);

const apiPath = (input: RequestInfo | URL) =>
  new URL(input instanceof Request ? input.url : input).pathname;
const respond = (status: number) => Promise.resolve(new Response(null, { status }));

async function joinedMeeting(fixture: ReturnType<typeof meetingFixture>) {
  const { meetings, keys, firstProvider, seed, start, session } = fixture;
  const space = await seed();
  await runAsTenant(space.actor, () =>
    meetings.connect(space.actor, keys[0]!.apiKey, keys[0]!.region),
  );
  const sessionId = await start(space);
  const connectionId = (await session(sessionId)).connectionId!;
  const work = { sessionId, spaceId: space.spaceId, connectionId };
  firstProvider.botStatus = "in_call_recording";
  await meetings.work({ ...work, action: "reconcile" });
  expect((await session(sessionId)).status).toBe("joined");
  return { space, work };
}

it
  .skipIf(!databaseUrl)
  .each(["reconcile", "expire", "leave", "cleanup", "transcript-check"] as const)(
  "closes the meeting when %s encounters a revoked key",
  (action) =>
    withMeetingConnections(async (fixture) => {
      const { prisma, response, service, session } = fixture;
      const { work } = await joinedMeeting(fixture);
      if (action === "cleanup" || action === "transcript-check") {
        await runAsSystem("add provider recording to fixture", () =>
          prisma.meetingSession.update({
            where: { id: work.sessionId },
            data: {
              recordingId: randomUUID(),
              ...(action === "transcript-check" && { status: "processing" }),
            },
          }),
        );
      }
      const worker = service();
      response.mockImplementation(() => Promise.resolve(new Response(null, { status: 503 })));
      await expect(worker.work({ ...work, action })).rejects.toMatchObject({ held: true });
      response.mockImplementation(() =>
        Promise.resolve(
          new Response(null, {
            status: 429,
            headers: { "retry-after": "20" },
          }),
        ),
      );
      await expect(worker.work({ ...work, action })).rejects.toMatchObject({ delayMs: 20_000 });
      expect((await session(work.sessionId)).closedAt).toBeNull();

      response.mockImplementation(() => respond(401));
      await expect(worker.work({ ...work, action })).rejects.toMatchObject({ held: true });
      expect(await session(work.sessionId)).toMatchObject({
        error: "meeting_key_invalid",
        closedAt: null,
      });
      await runAsSystem("age the meeting past its deadline", () =>
        prisma.meetingSession.update({
          where: { id: work.sessionId },
          data: { expiresAt: new Date(Date.now() - 60 * 60_000) },
        }),
      );
      await worker.work({ ...work, action });
      expect(await session(work.sessionId)).toMatchObject({
        status: "failed",
        error: "meeting_key_invalid",
        closedAt: expect.any(Date),
        activeKey: null,
      });
    }),
);

it.skipIf(!databaseUrl)("clears a revoked key during disconnect and accepts a new key", () =>
  withMeetingConnections(async (fixture) => {
    const { keys, meetings, response, session } = fixture;
    const { space, work } = await joinedMeeting(fixture);
    response.mockImplementation(() => Promise.resolve(new Response(null, { status: 401 })));
    await runAsTenant(space.actor, () => meetings.disconnect(space.actor));
    expect(await session(work.sessionId)).toMatchObject({
      status: "failed",
      error: "meeting_key_invalid",
      closedAt: expect.any(Date),
    });
    response.mockReset();
    await runAsTenant(space.actor, () =>
      meetings.connect(space.actor, keys[0]!.apiKey, keys[0]!.region),
    );
  }),
);

it.skipIf(!databaseUrl).each(["Space", "organization", "account"] as const)(
  "retires a meeting after a failed stop and %s deletion",
  (deleted) =>
    withMeetingConnections(async (fixture) => {
      const { prisma, pool, response, firstProvider, keys, meetings, service, seed } = fixture;
      const { space, work } = await joinedMeeting(fixture);
      const retained = deleted === "account" ? await seed(space) : undefined;
      const retirements = await runAsSystem("record meeting fixture retirement", () =>
        prisma.$transaction(async (tx) => {
          if (retained) {
            await tx.bot.update({
              where: { id: space.botId },
              data: { userId: retained.actor.userId },
            });
            return meetings.recordAccountRetirements(tx, space.actor.userId);
          }
          const jobs = await meetings.recordBotRetirements(tx, { ...space, id: space.botId });
          await tx.bot.delete({ where: { id: space.botId } });
          return jobs;
        }),
      );
      expect(retirements).toHaveLength(1);
      response.mockImplementation(() => Promise.resolve(new Response(null, { status: 503 })));
      await meetings.retireDeletedBotSessions(retirements);
      await runAsSystem("remove meeting fixture owner or Space", async () => {
        if (deleted === "Space") await prisma.space.delete({ where: { id: space.spaceId } });
        else if (deleted === "organization")
          await prisma.organization.delete({ where: { id: space.organizationId } });
        else {
          await prisma.user.delete({ where: { id: space.actor.userId } });
          expect(await prisma.bot.count({ where: { id: space.botId } })).toBe(1);
        }
      });
      const pending = await pool.query(
        "SELECT payload FROM graphile_worker._private_jobs WHERE key = $1",
        [retirements[0]!.replaceKey],
      );
      expect(pending.rows).toHaveLength(1);
      expect(JSON.stringify(pending.rows)).not.toContain(keys[0]!.apiKey);
      expect(JSON.stringify(pending.rows)).not.toContain("keyCiphertext");
      const saved = await runAsSystem("read sealed retirement before retry", () =>
        prisma.meetingRetirement.findUniqueOrThrow({ where: { sessionId: work.sessionId } }),
      );
      expect(saved.keyCiphertext).not.toContain(keys[0]!.apiKey);
      const worker = service();
      response.mockClear();
      await worker.work({ ...retirements[0]!.payload, spaceId: randomUUID() });
      await worker.work({ ...retirements[0]!.payload, connectionId: randomUUID() });
      expect(response).not.toHaveBeenCalled();
      response.mockReset();
      await expect(worker.work(retirements[0]!.payload)).rejects.toMatchObject({ held: true });
      expect(firstProvider.requests).toContainEqual(
        expect.objectContaining({
          method: "POST",
          path: expect.stringContaining("/leave_call/"),
        }),
      );

      firstProvider.botStatus = "done";
      firstProvider.recordingReady = true;
      await worker.work(retirements[0]!.payload);
      expect(firstProvider.requests).toContainEqual(
        expect.objectContaining({
          method: "DELETE",
          path: expect.stringContaining("/recording/"),
        }),
      );
      expect(
        await runAsSystem("inspect completed meeting fixture retirement", () =>
          prisma.meetingRetirement.count({ where: { sessionId: work.sessionId } }),
        ),
      ).toBe(0);
    }),
);

it.skipIf(!databaseUrl)("erases the detached credential when its cleanup deadline passes", () =>
  withMeetingConnections(async (fixture) => {
    const { prisma, pool, response, meetings, service } = fixture;
    const { space, work } = await joinedMeeting(fixture);
    const [retirement] = await runAsSystem("prepare meeting fixture retirement", () =>
      prisma.$transaction(async (tx) => {
        const jobs = await meetings.recordBotRetirements(tx, { ...space, id: space.botId });
        await tx.bot.delete({ where: { id: space.botId } });
        await tx.space.delete({ where: { id: space.spaceId } });
        return jobs;
      }),
    );
    response.mockImplementation(() => Promise.resolve(new Response(null, { status: 503 })));
    await expect(service().work(retirement!.payload)).rejects.toMatchObject({ held: true });
    await runAsSystem("age meeting retirement past its deadline", () =>
      prisma.meetingRetirement.update({
        where: { sessionId: work.sessionId },
        data: { expiresAt: new Date(0) },
      }),
    );
    response.mockClear();
    const [deadline] = (
      await pool.query("SELECT key FROM graphile_worker.jobs WHERE key = $1", [
        `meeting:${work.sessionId}:retire:deadline`,
      ])
    ).rows;
    expect(deadline).toBeDefined();
    // One last attempt, and the key goes whether or not it works.
    await service().work(retirement!.payload);
    expect(response).toHaveBeenCalledOnce();
    expect(
      await runAsSystem("inspect expired meeting fixture retirement", () =>
        prisma.meetingRetirement.count({ where: { sessionId: work.sessionId } }),
      ),
    ).toBe(0);
    expect(
      (
        await pool.query("SELECT key FROM graphile_worker.jobs WHERE key LIKE $1", [
          `meeting:${work.sessionId}:%`,
        ])
      ).rows,
    ).toEqual([]);
  }),
);

it.skipIf(!databaseUrl)("stops retrying when a provider keeps the expired bot in the call", () =>
  withMeetingConnections(async (fixture) => {
    const { prisma, pool, response, firstProvider, service, session } = fixture;
    const { work } = await joinedMeeting(fixture);
    response.mockImplementation((input) =>
      apiPath(input).endsWith("/leave_call/") ? respond(200) : undefined,
    );
    const worker = service();
    const ageExpiry = (age: number) =>
      runAsSystem("age meeting expiry", () =>
        prisma.meetingSession.update({
          where: { id: work.sessionId },
          data: { expiresAt: new Date(Date.now() - age) },
        }),
      );
    const due = (
      await pool.query("SELECT run_at FROM graphile_worker.jobs WHERE key = $1", [
        `meeting:${work.sessionId}:shutdown`,
      ])
    ).rows[0]?.run_at;
    expect(due?.getTime()).toBe((await session(work.sessionId)).expiresAt.getTime() + 5 * 60_000);
    await ageExpiry(1_000);
    await worker.work({ ...work, action: "expire" });
    expect((await session(work.sessionId)).status).toBe("leaving");
    expect(firstProvider.botStatus).toBe("in_call_recording");

    await ageExpiry(60 * 60_000);
    await worker.work({ ...work, action: "shutdown" });
    expect(await session(work.sessionId)).toMatchObject({
      status: "failed",
      error: "meeting_shutdown_unconfirmed",
      closedAt: expect.any(Date),
      activeKey: null,
    });
    const pending = await pool.query("SELECT key FROM graphile_worker.jobs WHERE key LIKE $1", [
      `meeting:${work.sessionId}:%`,
    ]);
    expect(pending.rows).toEqual([]);
  }),
);

it.skipIf(!databaseUrl)("stores a stable code when a meeting bot fails to join", () =>
  withMeetingConnections(async (fixture) => {
    const { meetings, keys, firstProvider, seed, start, session } = fixture;
    const space = await seed();
    await runAsTenant(space.actor, () =>
      meetings.connect(space.actor, keys[0]!.apiKey, keys[0]!.region),
    );
    const sessionId = await start(space);
    const connectionId = (await session(sessionId)).connectionId!;
    firstProvider.botStatus = "fatal";
    await meetings.work({ sessionId, spaceId: space.spaceId, connectionId, action: "reconcile" });
    expect(await session(sessionId)).toMatchObject({
      status: "failed",
      error: "meeting_join_failed",
    });
  }),
);

it.skipIf(!databaseUrl)("keeps a meeting whose working key is refused once", () =>
  withMeetingConnections(async (fixture) => {
    const { response, firstProvider, service, session } = fixture;
    const { work } = await joinedMeeting(fixture);
    response.mockImplementationOnce(() => respond(401));
    await expect(service().work({ ...work, action: "reconcile" })).rejects.toMatchObject({
      held: true,
    });
    expect(await session(work.sessionId)).toMatchObject({ status: "joined", closedAt: null });
    await service().work({ ...work, action: "leave" });
    expect(firstProvider.requests.some(({ path }) => path.endsWith("/leave_call/"))).toBe(true);
  }),
);

it.skipIf(!databaseUrl)("imports the transcript after a download link is refused", () =>
  withMeetingConnections(async (fixture) => {
    const { response, firstProvider, service, session } = fixture;
    const { work } = await joinedMeeting(fixture);
    firstProvider.botStatus = "done";
    firstProvider.recordingReady = true;
    firstProvider.transcriptStatus = "processing";
    await service().work({ ...work, action: "reconcile" });
    firstProvider.transcriptStatus = "done";
    let refused = 0;
    response.mockImplementation((_input, init) =>
      !new Headers(init?.headers).has("authorization") && !refused++ ? respond(401) : undefined,
    );
    const check = () => service().work({ ...work, action: "transcript-check" });
    await expect(check()).rejects.toMatchObject({ held: true });
    expect((await session(work.sessionId)).status).toBe("processing");
    await check();
    expect(await session(work.sessionId)).toMatchObject({ status: "ready", error: null });
  }),
);

it.skipIf(!databaseUrl).each(["a refused request", "a long outage"] as const)(
  "still stops the bot of a deleted Space after %s",
  (fault) =>
    withMeetingConnections(async (fixture) => {
      const { prisma, response, firstProvider, meetings, service, session } = fixture;
      const { space, work } = await joinedMeeting(fixture);
      const { expiresAt } = await session(work.sessionId);
      const [retirement] = await runAsSystem("delete the Space of a running meeting", () =>
        prisma.$transaction(async (tx) => {
          const jobs = await meetings.recordBotRetirements(tx, { ...space, id: space.botId });
          await tx.bot.delete({ where: { id: space.botId } });
          await tx.space.delete({ where: { id: space.spaceId } });
          return jobs;
        }),
      );
      const saved = () =>
        runAsSystem("read the kept meeting key", () =>
          prisma.meetingRetirement.findUnique({ where: { sessionId: work.sessionId } }),
        );
      expect((await saved())!.expiresAt.getTime()).toBe(expiresAt.getTime() + 15 * 60_000);
      if (fault === "a refused request") {
        response.mockImplementationOnce(() => respond(401));
        await expect(service().work(retirement!.payload)).rejects.toMatchObject({ held: true });
        expect(await saved()).not.toBeNull();
      } else {
        await runAsSystem("bring the worker back after the deadline", () =>
          prisma.meetingRetirement.update({
            where: { sessionId: work.sessionId },
            data: { expiresAt: new Date(0) },
          }),
        );
      }
      await service()
        .work(retirement!.payload)
        .catch(() => undefined);
      expect(firstProvider.requests.some(({ path }) => path.endsWith("/leave_call/"))).toBe(true);
      if (fault === "a long outage") expect(await saved()).toBeNull();
    }),
);

it.skipIf(!databaseUrl)("imports an overdue meeting that ended while nothing could look", () =>
  withMeetingConnections(async (fixture) => {
    const { prisma, firstProvider, service, session } = fixture;
    const { work } = await joinedMeeting(fixture);
    firstProvider.botStatus = "done";
    firstProvider.recordingReady = true;
    firstProvider.transcriptStatus = "done";
    await runAsSystem("age the meeting past its shutdown deadline", () =>
      prisma.meetingSession.update({
        where: { id: work.sessionId },
        data: { expiresAt: new Date(Date.now() - 6 * 60_000) },
      }),
    );
    await service().work({ ...work, action: "shutdown" });
    const seen = await session(work.sessionId);
    expect(seen).toMatchObject({ error: null, closedAt: expect.any(Date) });
    expect(seen.recordingId).not.toBeNull();
    await service().work({ ...work, action: "transcript-check" });
    expect(await session(work.sessionId)).toMatchObject({ status: "ready", error: null });
  }),
);

it.skipIf(!databaseUrl)("disconnects when the account may no longer delete a recording", () =>
  withMeetingConnections(async (fixture) => {
    const { prisma, response, keys, meetings } = fixture;
    const { space, work } = await joinedMeeting(fixture);
    await runAsSystem("leave a recording to delete", () =>
      prisma.meetingSession.update({
        where: { id: work.sessionId },
        data: { status: "ready", closedAt: new Date(), activeKey: null, recordingId: randomUUID() },
      }),
    );
    response.mockImplementation((_input, init) =>
      init?.method === "DELETE" ? respond(403) : undefined,
    );
    await runAsTenant(space.actor, () => meetings.disconnect(space.actor));
    await runAsTenant(space.actor, () =>
      meetings.connect(space.actor, keys[0]!.apiKey, keys[0]!.region),
    );
  }),
);

it.skipIf(!databaseUrl)("frees the meeting link after a bot refused recording has left", () =>
  withMeetingConnections(async (fixture) => {
    const { prisma, firstProvider, service, session } = fixture;
    const { work } = await joinedMeeting(fixture);
    await runAsSystem("record a refused capture", () =>
      prisma.meetingSession.update({
        where: { id: work.sessionId },
        data: { status: "failed", error: "meeting_capture_failed" },
      }),
    );
    firstProvider.botStatus = "done";
    await service().work({ ...work, action: "reconcile" });
    expect(await session(work.sessionId)).toMatchObject({
      status: "failed",
      error: "meeting_capture_failed",
      closedAt: expect.any(Date),
      activeKey: null,
    });
  }),
);

it.skipIf(!databaseUrl)("recovers a running meeting after its key was refused for a while", () =>
  withMeetingConnections(async (fixture) => {
    const { response, service, session } = fixture;
    const { work } = await joinedMeeting(fixture);
    response.mockImplementation(() => respond(401));
    await expect(service().work({ ...work, action: "reconcile" })).rejects.toMatchObject({
      held: true,
    });
    response.mockReset();
    await service().work({ ...work, action: "reconcile" });
    expect(await session(work.sessionId)).toMatchObject({ status: "joined", error: null });
  }),
);

it.skipIf(!databaseUrl)("waits for a transcript first requested long after the meeting ended", () =>
  withMeetingConnections(async (fixture) => {
    const { firstProvider, service, session } = fixture;
    const { work } = await joinedMeeting(fixture);
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      firstProvider.botStatus = "done";
      firstProvider.recordingReady = true;
      firstProvider.transcriptStatus = "processing";
      vi.setSystemTime(Date.now() + 5 * 60 * 60_000);
      await service().work({ ...work, action: "reconcile" });
      await service().work({ ...work, action: "transcript-check" });
      vi.setSystemTime(Date.now() + 40 * 60_000);
      await service().work({ ...work, action: "transcript-check" });
      expect((await session(work.sessionId)).status).toBe("processing");
      firstProvider.transcriptStatus = "done";
      await service().work({ ...work, action: "transcript-check" });
      expect((await session(work.sessionId)).status).toBe("ready");
    } finally {
      vi.useRealTimers();
    }
  }),
);

it.skipIf(!databaseUrl)("disconnects once a meeting the provider hides is past its deadline", () =>
  withMeetingConnections(async (fixture) => {
    const { prisma, response, keys, meetings, service, session } = fixture;
    const { space, work } = await joinedMeeting(fixture);
    await runAsSystem("leave a meeting whose recording never came", () =>
      prisma.meetingSession.update({
        where: { id: work.sessionId },
        data: {
          status: "processing",
          closedAt: new Date(Date.now() - 16 * 60_000),
          activeKey: null,
        },
      }),
    );
    response.mockImplementation((input) =>
      apiPath(input).includes("/bot/") ? respond(403) : undefined,
    );
    await runAsTenant(space.actor, () => meetings.disconnect(space.actor));
    await service().work({ ...work, sessionId: work.connectionId, action: "disconnect" });
    expect(await session(work.sessionId)).toMatchObject({ status: "ended", error: null });
    response.mockReset();
    await runAsTenant(space.actor, () =>
      meetings.connect(space.actor, keys[0]!.apiKey, keys[0]!.region),
    );
  }),
);

it.skipIf(!databaseUrl)("keeps the recording of a bot first told to leave past the deadline", () =>
  withMeetingConnections(async (fixture) => {
    const { prisma, response, firstProvider, service, session } = fixture;
    const { work } = await joinedMeeting(fixture);
    await runAsSystem("age the meeting past its last deadline", () =>
      prisma.meetingSession.update({
        where: { id: work.sessionId },
        data: { expiresAt: new Date(Date.now() - 11 * 60_000) },
      }),
    );
    response.mockImplementation((input) =>
      apiPath(input).endsWith("/leave_call/") ? respond(200) : undefined,
    );
    await expect(service().work({ ...work, action: "shutdown" })).rejects.toMatchObject({
      held: true,
    });
    firstProvider.botStatus = "done";
    firstProvider.recordingReady = true;
    await service().work({ ...work, action: "shutdown" });
    const seen = await session(work.sessionId);
    expect(seen).toMatchObject({ error: null, closedAt: expect.any(Date) });
    expect(["processing", "ready"]).toContain(seen.status);
  }),
);

it.skipIf(!databaseUrl)("asks for the transcript again after the account was out of credit", () =>
  withMeetingConnections(async (fixture) => {
    const { response, firstProvider, service, session } = fixture;
    const { work } = await joinedMeeting(fixture);
    firstProvider.botStatus = "done";
    firstProvider.recordingReady = true;
    response.mockImplementation((input) =>
      apiPath(input).includes("/transcript/") ? respond(402) : undefined,
    );
    await expect(service().work({ ...work, action: "reconcile" })).rejects.toMatchObject({
      held: true,
    });
    expect((await session(work.sessionId)).status).toBe("processing");
    response.mockReset();
    await service().work({ ...work, action: "transcript" });
    await service().work({ ...work, action: "transcript-check" });
    expect(await session(work.sessionId)).toMatchObject({ status: "ready", error: null });
  }),
);
