import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type {
  BackgroundJob,
  MessagingInboundMessage,
  MessagingSurface,
  TeamChatInboundMessage,
} from "@rakazo/adapter-kit";
import { teamChatEngageJobKey } from "@rakazo/adapter-kit";
import {
  GraphileJobPublisher,
  MessagingDelivery,
  migrateJobQueue,
  TeamChat,
  teamChatMirrorLeaseKey,
} from "@rakazo/adapters";
import type { CustomerCare } from "@rakazo/contracts";
import { DEFAULT_CUSTOMER_CARE } from "@rakazo/contracts";
import { deferred as held } from "@rakazo/core/test-async";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  contentEncryptionOf,
  createDb,
  createPool,
  createRepos,
  customerCare,
  handCustomerChat,
  heldLeases,
  listCustomerChannels,
  OUTBOUND_KEY_SCOPE,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
  saveCustomerCare,
  sendUserMessage as sendUserMessageTo,
} from "@rakazo/db";
import { Hono } from "hono";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { storeInboundAttachment } from "../content/artifacts.js";
import { wakeMessageRoutines } from "./messaging-routine-wakes.js";
import { startMessagingRuntime } from "./messaging-runtime.js";
import { TeamChatBridge } from "./team-chat-bridge.js";

const databaseUrl = process.env.DATABASE_URL;
const ownerUrl = process.env.DATABASE_MIGRATION_URL;
const describePostgres =
  process.env.VERIFY_DATABASE && databaseUrl && ownerUrl ? describe : describe.skip;

describePostgres("team chat engagement through Graphile jobs (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let owner: ReturnType<typeof createPool>;
  let system: PrismaClient;
  let graphile: GraphileJobPublisher;
  let identity: Awaited<ReturnType<typeof provisionMessagingIdentity>>;
  const address = `teamchat-${randomUUID()}@example.test`;
  /** Run continuations this process started; the rest go to Graphile. */
  const continued: string[] = [];

  beforeAll(async () => {
    await migrateJobQueue(ownerUrl!);
    db = createDb(databaseUrl!, { encryptContent: true });
    owner = createPool(ownerUrl!);
    system = asSystem(db.prisma);
    await runAsSystem("activate messaging encryption", () =>
      contentEncryptionOf(db.prisma)!.ring.current(OUTBOUND_KEY_SCOPE),
    );
    graphile = new GraphileJobPublisher(db.pool);
    identity = await runAsSystem("teamchat fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
  });

  afterAll(async () => {
    if (identity) {
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.organization.deleteMany({ where: { id: identity.spaceId } });
      await system.user.deleteMany({ where: { id: identity.userId } });
    }
    await graphile?.close();
    await owner?.end();
    await db?.prisma.$disconnect();
    await db?.pool.end();
  });

  const jobs = {
    enqueue: async (job: BackgroundJob) => {
      if (job.name === "run.continue") continued.push(job.payload.runId);
      else await graphile.enqueue(job);
    },
    enqueueIn: (...args: Parameters<GraphileJobPublisher["enqueueIn"]>) =>
      graphile.enqueueIn(...args),
    cancelIn: (...args: Parameters<GraphileJobPublisher["cancelIn"]>) => graphile.cancelIn(...args),
    cancel: (key: string) => graphile.cancel(key),
  };
  const events = {
    sendUserMessage: (input: Parameters<typeof sendUserMessageTo>[1]) =>
      sendUserMessageTo(system, input),
    notify: vi.fn(async () => undefined),
  };

  function teamChat(judge?: ConstructorParameters<typeof TeamChat>[0]["judge"]) {
    return new TeamChat({ prisma: system, events, jobs, judge, ambientDebounceMs: 0 });
  }

  function bridge(
    chat = teamChat(),
    storeAttachment?: ConstructorParameters<typeof TeamChatBridge>[0]["storeAttachment"],
    fetchThreadHistory?: ConstructorParameters<typeof TeamChatBridge>[0]["fetchThreadHistory"],
  ) {
    return new TeamChatBridge({
      prisma: system,
      teamChat: chat,
      jobs,
      storeAttachment,
      fetchThreadHistory,
      providerId: "slack",
      botId: identity.botId,
    });
  }

  function message(overrides: Partial<TeamChatInboundMessage> = {}): TeamChatInboundMessage {
    return {
      eventId: `Ev-${randomUUID()}`,
      workspaceId: "T-1",
      kind: "mention",
      conversationKey: `channel:C-${identity.botId}`,
      conversationId: "slack:C-1",
      replyThreadId: null,
      senderId: "U-1",
      senderName: "Ada",
      content: "Can you look at the release?",
      ...overrides,
    };
  }

  async function job(key: string) {
    const { rows } = await owner.query<{ run_at: Date; queue_name: string | null }>(
      `select jobs.run_at, queues.queue_name
       from graphile_worker._private_jobs as jobs
       left join graphile_worker._private_job_queues as queues on queues.id = jobs.job_queue_id
       where jobs.key = $1`,
      [key],
    );
    return rows[0];
  }

  function row(id: string) {
    return system.externalMessage.findUniqueOrThrow({ where: { id } });
  }

  async function nextSeq(threadId: string) {
    const thread = await system.thread.update({
      where: { id: threadId },
      data: { nextMessageSeq: { increment: 1 } },
      select: { nextMessageSeq: true },
    });
    return thread.nextMessageSeq;
  }

  async function reply(threadId: string, runId: string, text: string) {
    return system.message.create({
      data: {
        threadId,
        seq: await nextSeq(threadId),
        role: "bot",
        botId: identity.botId,
        runId,
        blocks: [{ kind: "text", text }],
      },
    });
  }

  /** Delivery whose provider records each post. */
  function replies() {
    const sent: Array<{ threadId: string; body: string }> = [];
    const messaging = {
      platforms: () => [],
      sendToThread: vi.fn(async (request: { threadId: string; body: string }) => {
        sent.push({ threadId: request.threadId, body: request.body });
        return { handle: `1700.${sent.length + 1}` };
      }),
    } as unknown as MessagingSurface;
    const delivery = () =>
      new MessagingDelivery({
        prisma: system,
        messaging,
        events,
        jobs,
        artifacts: { get: vi.fn() },
      });
    return { delivery, sent };
  }

  it("starts a mention's run in the process that receives it and removes its backup job", async () => {
    const received = await runAsSystem("teamchat mention", () => bridge().receive(message()));
    const recorded = await row(received.externalMessageId);
    expect({
      status: recorded.status,
      continued: continued.includes(recorded.runId!),
      transcript: Boolean(recorded.threadMessageId),
      backup: await job(teamChatEngageJobKey(recorded.id)),
    }).toEqual({ status: "running", continued: true, transcript: true, backup: undefined });
  });

  it("seals both the live mention and the earlier messages it brings in", async () => {
    const conversationKey = `channel:history-${randomUUID()}`;
    const earlier = message({ conversationKey, kind: "ambient", content: "Earlier release notes" });
    const live = message({ conversationKey, replyThreadId: earlier.eventId });
    const received = await runAsSystem("teamchat history", () =>
      bridge(teamChat(), undefined, async () => [earlier]).receive(live),
    );
    const current = await row(received.externalMessageId);
    expect(current.content).toBe(live.content);
    const history = await system.externalMessage.findFirstOrThrow({
      where: {
        externalConversationId: current.externalConversationId,
        providerEventId: earlier.eventId,
      },
    });
    expect(history).toMatchObject({ content: earlier.content, engagementReason: "thread_history" });
    expect(history.threadMessageId).toBeTruthy();
    const stored = await owner.query(
      'SELECT content FROM external_messages WHERE "externalConversationId" = $1',
      [current.externalConversationId],
    );
    expect(stored.rows).toHaveLength(2);
    for (const record of stored.rows) expect(record.content).toMatch(/^rkz1:/);
  });

  it("keeps a Business chat's file to its person and a channel's shared", async () => {
    const artifacts = { put: async () => ({ id: randomUUID() }), remove: async () => undefined };
    const chat = bridge(teamChat(), ({ spaceId, userId, ...input }) =>
      storeInboundAttachment(
        { prisma: system, artifacts: artifacts as never },
        { spaceId, userId },
        input,
      ),
    );
    const savedFor = async (workspaceId: string) => {
      const name = `${randomUUID()}.txt`;
      const file = {
        name,
        mimeType: "text/plain",
        fetch: async () => new TextEncoder().encode("x"),
      };
      await chat.receive(
        message({ workspaceId, conversationKey: `c-${randomUUID()}`, attachments: [file] }),
      );
      return (await system.artifact.findFirstOrThrow({ where: { name } })).memberUserId;
    };
    expect(await savedFor(`biz:conn-1:${identity.botId}`)).toBe(identity.userId);
    expect(await savedFor("T-1")).toBeNull();
  });

  it("schedules the end of routine routing as a job that hands the message to the agent", async () => {
    const before = Date.now();
    const deferred = await runAsSystem("teamchat routing", () =>
      bridge().receive(message(), { defer: true }),
    );
    expect(deferred.deferred).toBe(true);
    const expiry = await job(teamChatEngageJobKey(deferred.externalMessageId));
    expect(expiry!.run_at.getTime()).toBeGreaterThanOrEqual(before + 2 * 60_000 - 1_000);

    // The process routing it stopped; the job fires when routing's time is up.
    await teamChat().engageJob(deferred.externalMessageId);
    const answered = await row(deferred.externalMessageId);
    expect({ status: answered.status, run: Boolean(answered.runId) }).toEqual({
      status: "running",
      run: true,
    });
    expect(await job(teamChatEngageJobKey(deferred.externalMessageId))).toBeUndefined();
  });

  it("lets only one of a routine wake and the agent answer a deferred message", async () => {
    const routine = await system.routine.create({
      data: {
        spaceId: identity.spaceId,
        botId: identity.botId,
        userId: identity.userId,
        name: "Release desk",
        prompt: "Handle release requests.",
        crons: [],
        active: true,
        subscriptions: [{ kind: "chat", provider: "slack" }],
      },
    });
    try {
      for (let round = 0; round < 3; round += 1) {
        const inbound = message();
        const deferred = await runAsSystem("teamchat routing", () =>
          bridge().receive(inbound, { defer: true }),
        );
        const event = {
          type: "message",
          provider: "slack",
          handle: inbound.eventId,
          threadId: inbound.conversationId,
          isDirect: false,
          from: inbound.senderId,
          fromLabel: inbound.senderName,
          channelName: null,
          participants: [],
          content: inbound.content,
          mediaUrl: null,
        } satisfies MessagingInboundMessage;
        // Routing races the job that fires when its time is up.
        await runAsSystem("teamchat race", () =>
          Promise.all([
            wakeMessageRoutines({ prisma: system, events, jobs }, deferred, event, {
              deliveryProvider: "slack",
              externalMessageId: deferred.externalMessageId,
            }),
            teamChat().engageJob(deferred.externalMessageId),
          ]),
        );
        const settled = await row(deferred.externalMessageId);
        const wakes = await system.message.count({
          where: {
            threadId: deferred.threadId,
            blocks: { array_contains: [{ kind: "delivery" }] },
          },
        });
        const agentRuns = settled.runId ? 1 : 0;
        expect({ answers: agentRuns + (settled.status === "ignored" ? 1 : 0) }).toEqual({
          answers: 1,
        });
        expect(settled.status === "ignored" ? wakes > 0 : true).toBe(true);
      }
    } finally {
      await system.routine.delete({ where: { id: routine.id } });
    }
  });

  it("leaves a message another process is still mirroring to that process", async () => {
    const download = held();
    const storing = held();
    const first = bridge(teamChat(), async () => {
      storing.resolve();
      await download.promise;
      throw new Error("download failed");
    });
    const delivery = message({
      attachments: [
        { name: "plan.pdf", mimeType: "application/pdf", fetch: async () => new Uint8Array() },
      ],
    });

    const receiving = runAsSystem("teamchat first delivery", () => first.receive(delivery));
    await storing.promise;
    const redelivered = await runAsSystem("teamchat redelivery", () => bridge().receive(delivery));
    const leased = await heldLeases(system, [
      teamChatMirrorLeaseKey(redelivered.externalMessageId),
    ]);
    const waiting = await row(redelivered.externalMessageId);
    download.resolve();
    const received = await receiving;
    const answered = await row(received.externalMessageId);

    expect({
      redelivered: redelivered.deferred,
      leased: leased.size,
      waiting: { status: waiting.status, transcript: waiting.threadMessageId },
      answered: { status: answered.status, transcript: Boolean(answered.threadMessageId) },
      released: (await heldLeases(system, [teamChatMirrorLeaseKey(answered.id)])).size,
      transcripts: await system.message.count({
        where: { clientNonce: `teamchat-transcript:slack:${delivery.eventId}` },
      }),
    }).toEqual({
      redelivered: false,
      leased: 1,
      waiting: { status: "received", transcript: null },
      answered: { status: "running", transcript: true },
      released: 0,
      transcripts: 1,
    });
  });

  it("drops a message for a Space being deleted, keeping its transcript and starting no run", async () => {
    await system.space.update({
      where: { id: identity.spaceId },
      data: {
        deletingAt: new Date(),
        deletionClaimId: `organization-deletion:${identity.spaceId}:x`,
      },
    });
    try {
      const received = await runAsSystem("teamchat deleting", () => bridge().receive(message()));
      const dropped = await row(received.externalMessageId);
      expect({
        status: dropped.status,
        run: dropped.runId,
        transcript: Boolean(dropped.threadMessageId),
        backup: await job(teamChatEngageJobKey(dropped.id)),
      }).toEqual({ status: "ignored", run: null, transcript: true, backup: undefined });
    } finally {
      await system.space.update({
        where: { id: identity.spaceId },
        data: { deletingAt: null, deletionClaimId: null },
      });
    }
  });

  it("records a finished run's team-chat reply once and sends it to the thread it came from", async () => {
    const received = await runAsSystem("teamchat reply", () =>
      bridge().receive(message({ replyThreadId: "1700.1" })),
    );
    const { runId } = await row(received.externalMessageId);
    await system.run.update({ where: { id: runId! }, data: { status: "completed" } });
    const thread = await system.thread.findUniqueOrThrow({
      where: { id: received.threadId },
      select: { nextMessageSeq: true },
    });
    await system.message.create({
      data: {
        threadId: received.threadId,
        seq: thread.nextMessageSeq + 100,
        role: "bot",
        botId: identity.botId,
        runId,
        blocks: [{ kind: "text", text: "Release looks good." }],
      },
    });
    const { delivery, sent } = replies();
    // The finishing process and the run's reply job both deliver it.
    await Promise.all([delivery().deliverRun(runId!), delivery().deliverRun(runId!)]);
    expect(sent).toEqual([{ threadId: "slack:C-1:1700.1", body: "Release looks good." }]);
    expect((await row(received.externalMessageId)).status).toBe("delivered");
  });

  it("relays a delegated reply once, past the previous release's marker and its deferred drop", async () => {
    const received = await runAsSystem("teamchat delegation", () =>
      bridge().receive(message({ replyThreadId: "1800.1" })),
    );
    const { runId } = await row(received.externalMessageId);
    const asked = await reply(received.threadId, runId!, "Asking the research bot.");
    const delegated = async (text: string) => {
      const source = await system.message.create({
        data: {
          threadId: received.threadId,
          seq: await nextSeq(received.threadId),
          role: "user",
          blocks: [{ kind: "text", text: "Look into the release." }],
          replyToMessageId: asked.id,
        },
      });
      const run = await system.run.create({
        data: {
          spaceId: identity.spaceId,
          botId: identity.botId,
          userId: identity.userId,
          threadId: received.threadId,
          prompt: "delegated",
          status: "completed",
          trigger: "bot_message",
          sourceMessageId: source.id,
        },
      });
      await reply(received.threadId, run.id, text);
      return run.id;
    };
    const byPrevious = await delegated("Posted by the previous release.");
    const unposted = await delegated("Not posted yet.");
    const afterDrop = await delegated("Ended after the drop.");
    const marker = async (id: string) =>
      (
        await owner.query<{ marked: boolean }>(
          `SELECT "teamChatMirroredAt" IS NOT NULL AS marked FROM runs WHERE id = $1`,
          [id],
        )
      ).rows[0]?.marked;
    const migration = readFileSync(
      fileURLToPath(
        new URL(
          "../../../../packages/db/prisma/migrations/20261214120100_drop_hand_rolled_delivery_state/migration.sql",
          import.meta.url,
        ),
      ),
      "utf8",
    );
    const { delivery, sent } = replies();

    // While the previous release still runs: its marker stops this release, and this release's
    // own relay sets it so the previous release's bridge passes it over.
    await owner.query(`ALTER TABLE runs ADD COLUMN "teamChatMirroredAt" TIMESTAMP(3)`);
    await owner.query(
      `UPDATE runs SET "teamChatMirroredAt" = now() AT TIME ZONE 'UTC' WHERE id = $1`,
      [byPrevious],
    );
    await delivery().deliverRun(byPrevious);
    await Promise.all([delivery().deliverRun(unposted), delivery().deliverRun(unposted)]);
    expect(sent).toEqual([{ threadId: "slack:C-1:1800.1", body: "Not posted yet." }]);
    expect(await marker(unposted)).toBe(true);

    // The deferred drop, with the columns it drops put back.
    await owner.query(
      `ALTER TABLE messaging_outbound ADD COLUMN "attempts" INTEGER, ADD COLUMN "nextAttemptAt" TIMESTAMP(3)`,
    );
    await owner.query(
      `ALTER TABLE external_messages ADD COLUMN "attempts" INTEGER, ADD COLUMN "nextAttemptAt" TIMESTAMP(3),
         ADD COLUMN "lastError" TEXT, ADD COLUMN "providerReplyHandle" TEXT, ADD COLUMN "deliveredAt" TIMESTAMP(3)`,
    );
    await owner.query(migration);
    expect(
      await system.messagingOutbound.findUnique({
        where: { idempotencyKey: `team-chat-run:${byPrevious}` },
        select: { status: true, providerHandle: true, identityId: true, threadId: true },
      }),
    ).toEqual({ status: "sent", providerHandle: "", identityId: null, threadId: null });

    // A reply job still pending after the drop finds the carried row; a new relay goes out once.
    await delivery().deliverRun(byPrevious);
    await delivery().deliverRun(afterDrop);
    await delivery().deliverRun(afterDrop);
    expect(sent.map((post) => post.body)).toEqual(["Not posted yet.", "Ended after the drop."]);
  });

  it("decides a person's message on the next pass behind a full batch of digests not yet due", async () => {
    const conversationKey = `channel:digests-${randomUUID()}`;
    const judge = {
      decide: vi.fn(async (_input: { messages: Array<{ content: string }> }) => ({
        act: false,
        reason: "Nothing to add.",
      })),
    };
    await system.bot.update({
      where: { id: identity.botId },
      data: { teamChatAmbientEnabled: true },
    });
    const chat = teamChat(judge);
    const person = await runAsSystem("teamchat ambient", () =>
      bridge(chat).receive(message({ kind: "ambient", conversationKey, content: "Any update?" })),
    );
    const { externalConversationId } = await row(person.externalMessageId);
    await system.externalConversation.update({
      where: { id: externalConversationId },
      data: {
        automatedSenderPolicies: { "B-digest": { name: "Digest", mode: "rollup", rollupHours: 6 } },
      },
    });
    const judgedAt = new Date(Date.now() - 60 * 60 * 1000);
    const digest = (index: number, fields: object) => ({
      externalConversationId,
      providerEventId: `Ev-digest-${randomUUID()}`,
      kind: "ambient",
      senderId: "B-digest",
      senderName: "Digest",
      senderIsBot: true,
      content: `Build ${index} passed`,
      createdAt: new Date(Date.now() - 10 * 60 * 1000 + index),
      ...fields,
    });
    // Its last digest was decided an hour ago; 120 more wait for the period, all older than the person.
    await system.externalMessage.createMany({
      data: [
        digest(0, { status: "ignored", judgedAt }),
        ...Array.from({ length: 120 }, (_, index) => digest(index + 1, { status: "observed" })),
      ],
    });

    await chat.ambientJob(externalConversationId);

    expect(judge.decide).toHaveBeenCalledOnce();
    expect(judge.decide.mock.calls[0]![0].messages.map((m) => m.content)).toEqual(["Any update?"]);
    expect((await row(person.externalMessageId)).status).toBe("ignored");
    expect(
      await system.externalMessage.count({
        where: { externalConversationId, senderId: "B-digest", status: "observed" },
      }),
    ).toBe(120);
    const next = await owner.query<{ run_at: Date }>(
      `select run_at from graphile_worker._private_jobs where key = $1`,
      [`team_chat.ambient:${externalConversationId}`],
    );
    expect(next.rows[0]?.run_at.getTime()).toBe(judgedAt.getTime() + 6 * 60 * 60 * 1000);
  });

  it("decides a quiet conversation's ambient messages in one queued job", async () => {
    const conversationKey = `channel:ambient-${randomUUID()}`;
    const judge = { decide: vi.fn(async () => ({ act: true, reason: "Asked about a date." })) };
    await system.bot.update({
      where: { id: identity.botId },
      data: { teamChatAmbientEnabled: true },
    });
    const chat = teamChat(judge);
    const first = await runAsSystem("teamchat ambient", () =>
      bridge(chat).receive(message({ kind: "ambient", conversationKey, content: "Morning" })),
    );
    const second = await runAsSystem("teamchat ambient", () =>
      bridge(chat).receive(
        message({ kind: "ambient", conversationKey, content: "When does it ship?" }),
      ),
    );
    const { externalConversationId } = await row(first.externalMessageId);
    const decision = await job(`team_chat.ambient:${externalConversationId}`);
    expect(decision?.queue_name).toBe(`team_chat.ambient:${externalConversationId}`);

    await chat.ambientJob(externalConversationId);
    const [morning, question] = [
      await row(first.externalMessageId),
      await row(second.externalMessageId),
    ];
    expect(question.batchContext).toContain("Morning");
    const stored = await owner.query(
      'SELECT "batchContext", "engagementReason" FROM external_messages WHERE id = $1',
      [question.id],
    );
    expect(stored.rows[0]).toEqual({
      batchContext: expect.stringMatching(/^rkz1:/),
      engagementReason: expect.stringMatching(/^rkz1:/),
    });
    expect({
      judged: judge.decide.mock.calls.length,
      morning: morning.status,
      question: question.status,
      run: continued.includes(question.runId!),
    }).toEqual({ judged: 1, morning: "ignored", question: "running", run: true });
  });

  async function businessRuntime() {
    let sink!: (event: MessagingInboundMessage) => Promise<void>;
    const publishSpaceChange = vi.fn(async () => {});
    const runtime = await startMessagingRuntime({
      app: new Hono(),
      prisma: system,
      events: { ...events, publishSpaceChange } as never,
      jobs: graphile,
      sandbox: {} as never,
      secrets: {} as never,
      artifacts: {} as never,
      env: { maxUploadSizeBytes: 10, messagingOpenSignup: false } as never,
      messaging: {
        onInbound: (onInbound: typeof sink) => {
          sink = onInbound;
        },
        platforms: () => [],
      } as never,
      messagingInstallations: undefined,
      delivery: {} as never,
      teamChat: teamChat(),
    });
    return { runtime, deliver: sink, publishSpaceChange };
  }

  it("keeps a redelivered business message with the bot that took it before a relink", async () => {
    const [first, second, third] = await Promise.all(
      ["First", "Second", "Third"].map((name) =>
        createRepos(system).createBot(
          {
            userId: identity.userId,
            spaceId: identity.spaceId,
            email: address,
            isDeploymentOwner: false,
          },
          { name, description: "", instructions: "", notifyOnFinish: false },
        ),
      ),
    );
    const link = await system.messagingIdentity.create({
      data: {
        provider: "telegram",
        address,
        userId: identity.userId,
        spaceId: identity.spaceId,
        botId: first!.id,
      },
    });
    const { runtime, deliver, publishSpaceChange } = await businessRuntime();
    const business = (connection: string, handle: string) =>
      ({
        type: "message",
        provider: "telegram",
        handle,
        threadId: `telegram:biz:${connection}:222`,
        isDirect: true,
        from: "222",
        fromLabel: "Bob",
        businessOwnerAddress: address,
        workspaceId: `biz:${connection}`,
        conversationKey: "222",
        channelName: "Bob",
        participants: [],
        content: "Are you free tomorrow?",
        mediaUrl: null,
      }) satisfies MessagingInboundMessage;
    const taken = () =>
      system.externalMessage.findMany({
        where: { senderId: "222", externalConversation: { userId: identity.userId } },
        select: {
          id: true,
          providerEventId: true,
          status: true,
          externalConversation: { select: { botId: true, conversationId: true } },
        },
        orderBy: { createdAt: "asc" },
      });

    // Telegram sends a message again when it did not hear that the first delivery was taken.
    await deliver(business("conn-1", "222:21"));
    await system.messagingIdentity.update({
      where: { id: link.id },
      data: { botId: second!.id },
    });
    await deliver(business("conn-1", "222:21"));
    await deliver(business("conn-1", "222:22"));
    await deliver(business("conn-2", "222:21"));

    expect(
      (await taken()).map(({ providerEventId, status, externalConversation }) => [
        externalConversation.conversationId,
        providerEventId,
        externalConversation.botId,
        status,
      ]),
    ).toEqual([
      ["telegram:biz:conn-1:222", "222:21", first!.id, "observed"],
      ["telegram:biz:conn-1:222", "222:22", second!.id, "observed"],
      ["telegram:biz:conn-2:222", "222:21", second!.id, "observed"],
    ]);

    const provider = "telegram";
    const workspaceId = `biz:conn-1:${second!.id}`;
    const { userId, spaceId } = identity;
    const botId = third!.id;
    await system.customerChannel.update({
      where: { provider_workspaceId: { provider, workspaceId } },
      data: { care: { replies: "review", guide: "Shirts only" } },
    });
    await system.externalConversation.updateMany({
      where: { provider, workspaceId, userId },
      data: { channelPaused: true },
    });
    await system.messagingIdentity.update({ where: { id: link.id }, data: { botId } });
    publishSpaceChange.mockClear();
    await deliver(business("conn-1", "222:23"));
    expect(publishSpaceChange).toHaveBeenCalledWith(spaceId, "integrations");
    const moved = { provider, workspaceId: `biz:conn-1:${botId}` };
    expect(await customerCare(system, moved)).toMatchObject({
      replies: "review",
      guide: "Shirts only",
    });
    expect(
      await system.externalMessage.findFirstOrThrow({
        where: { providerEventId: "222:23", externalConversation: { ...moved, userId } },
        select: { status: true, externalConversation: { select: { channelPaused: true } } },
      }),
    ).toEqual({ status: "ignored", externalConversation: { channelPaused: true } });
    await system.customerChannel.update({
      where: { provider_workspaceId: moved },
      data: {
        care: {
          replies: "off",
          repliesWhenOn: "review",
          newCustomers: "wait",
          guide: "Shirts only",
        },
      },
    });
    await deliver(business("conn-1", "222:24"));
    await deliver(business("conn-3", "222:25"));
    await runtime.stop();
    expect(
      await customerCare(system, { provider, workspaceId: `biz:conn-3:${botId}` }),
    ).toMatchObject({
      replies: "off",
      repliesWhenOn: "review",
      newCustomers: "wait",
      guide: "",
    });
  });

  describe("one shop owner's Telegram Business customers", () => {
    const provider = "telegram";
    let owned: Awaited<ReturnType<typeof provisionMessagingIdentity>>;
    let actor: Parameters<typeof saveCustomerCare>[1];
    let bots: string[];
    let shop: Awaited<ReturnType<typeof businessRuntime>>;
    /** A business account of the owner's: its address, as Telegram names it. */
    const link = (address: string, botId: string) =>
      system.messagingIdentity.upsert({
        where: { provider_address: { provider, address } },
        create: { provider, address, botId, userId: owned.userId, spaceId: owned.spaceId },
        update: { botId },
      });
    /** What became of a customer's message, and of their chat. */
    const write = async (address: string, connection: string, customer: string) => {
      const handle = `${customer}:${randomUUID()}`;
      await shop.deliver({
        type: "message",
        provider,
        handle,
        threadId: `telegram:biz:${connection}:${customer}`,
        isDirect: true,
        from: customer,
        fromLabel: "Bob",
        businessOwnerAddress: address,
        workspaceId: `biz:${connection}`,
        conversationKey: customer,
        channelName: "Bob",
        participants: [],
        content: "Do you have this in blue?",
        mediaUrl: null,
      });
      const { status, externalConversation } = await system.externalMessage.findFirstOrThrow({
        where: { providerEventId: handle, externalConversation: { userId: owned.userId } },
        select: { status: true, externalConversation: { select: { channelPaused: true } } },
      });
      return { status, paused: externalConversation.channelPaused };
    };
    const answers = { status: "observed", paused: false };
    const leaves = { status: "ignored", paused: true };
    const channel = (connection: string, botId: string) => ({
      provider,
      workspaceId: `biz:${connection}:${botId}`,
    });
    const save = (connection: string, botId: string, change: Partial<CustomerCare>) =>
      runAsTenant(actor, () =>
        saveCustomerCare(
          db.prisma,
          actor,
          `${provider}/${channel(connection, botId).workspaceId}`,
          change,
        ),
      );
    const channels = () => runAsTenant(actor, () => listCustomerChannels(db.prisma, actor));
    const hand = async (connection: string, botId: string, customer: string, paused: boolean) => {
      const { id } = await system.externalConversation.findFirstOrThrow({
        where: { ...channel(connection, botId), externalKey: customer },
        select: { id: true },
      });
      await runAsTenant(actor, () =>
        db.prisma.$transaction((tx) => handCustomerChat(tx, actor, id, paused)),
      );
    };
    /** What the release before this one left: no account on any channel. */
    const beforeUpgrade = () =>
      system.customerChannel.updateMany({
        where: { userId: owned.userId },
        data: { account: null },
      });
    const asked = async () =>
      (
        await system.customerAction.findMany({
          where: { userId: owned.userId, kind: "new_customer", status: "pending" },
          select: { externalConversation: { select: { workspaceId: true } } },
        })
      ).map((row) => row.externalConversation.workspaceId);

    beforeEach(async () => {
      const email = `shop-${randomUUID()}@example.test`;
      owned = await runAsSystem("business shop fixture", () =>
        provisionMessagingIdentity(db.prisma, { provider: "email", address: email }),
      );
      actor = { userId: owned.userId, spaceId: owned.spaceId, email, isDeploymentOwner: false };
      bots = [];
      for (const name of ["A", "B", "C"]) {
        const bot = await createRepos(system).createBot(actor, {
          name,
          description: "",
          instructions: "",
          notifyOnFinish: false,
        });
        bots.push(bot!.id);
      }
      shop = await businessRuntime();
    });

    afterEach(async () => {
      await shop.runtime.stop();
      await system.messagingIdentity.deleteMany({ where: { userId: owned.userId } });
      await system.organization.deleteMany({ where: { id: owned.spaceId } });
      await system.user.deleteMany({ where: { id: owned.userId } });
    });

    it("keeps the mode and a taken-over chat when the bot is removed and added again", async () => {
      const [a] = bots as [string];
      const me = randomUUID();
      const [first, second, third] = [randomUUID(), randomUUID(), randomUUID()];
      await link(me, a);
      expect(await write(me, first, "1")).toEqual(answers);
      expect(await write(me, first, "2")).toEqual(answers);
      await save(first, a, { replies: "review" });
      await hand(first, a, "1", true);

      expect(await write(me, second, "1")).toEqual(leaves);
      expect(await write(me, second, "2")).toEqual(answers);
      expect(await customerCare(system, channel(second, a))).toMatchObject({ replies: "review" });

      // The chats of a removed connection reach nobody any more.
      const connected = (await channels()).filter((row) => row.connected);
      expect(connected.map((row) => row.id)).toEqual([
        `${provider}/${channel(second, a).workspaceId}`,
      ]);

      // Given back to the bot, it stays the bot's on the next connection too.
      await hand(second, a, "1", false);
      expect(await write(me, third, "1")).toEqual(answers);
    });

    it("keeps the latest mode and takeovers from one bot to another and back", async () => {
      const [a, b] = bots as [string, string];
      const me = randomUUID();
      const connection = randomUUID();
      await link(me, a);
      await write(me, connection, "1");
      await write(me, connection, "2");
      await write(me, connection, "3");
      await save(connection, a, { replies: "auto", guide: "Shirts only" });
      await hand(connection, a, "3", true);

      await link(me, b);
      expect(await write(me, connection, "1")).toEqual(answers);
      expect(await write(me, connection, "3")).toEqual(leaves);
      await hand(connection, b, "1", true);
      await hand(connection, b, "3", false);
      await save(connection, b, { replies: "off", guide: "Shoes only" });

      await link(me, a);
      // The first bot's screen shows what will happen, before any message and while it is edited.
      expect((await channels()).map((row) => [row.botId, row.care.replies])).toEqual(
        expect.arrayContaining([
          [a, "off"],
          [b, "off"],
        ]),
      );
      await save(connection, a, { guide: "Shirts and hats" });
      expect(await write(me, connection, "1")).toEqual(leaves);
      expect(await write(me, connection, "2")).toEqual({ status: "ignored", paused: false });
      expect(await customerCare(system, channel(connection, a))).toMatchObject({
        replies: "off",
        repliesWhenOn: "auto",
        guide: "Shirts and hats",
      });
      await save(connection, a, { replies: "auto" });
      expect(await write(me, connection, "3")).toEqual(answers);
      // A change saved on a bot the account has left never reaches the one that answers.
      await save(connection, b, { replies: "review" });
      await write(me, connection, "2");
      expect(await customerCare(system, channel(connection, a))).toMatchObject({ replies: "auto" });
    });

    it("leaves a working connection alone on the first message after the upgrade", async () => {
      const [a, b, c] = bots as [string, string, string];
      const [me, other] = [randomUUID(), randomUUID()];
      const [old, working, fresh] = [randomUUID(), randomUUID(), randomUUID()];
      await link(me, a);
      await write(me, old, "1");
      await write(me, old, "2");
      await save(old, a, { replies: "off", guide: "Shirts only" });
      await hand(old, a, "1", true);
      await link(other, b);
      await write(other, working, "1");
      await system.customerChannel.deleteMany({ where: channel(working, b) });
      await beforeUpgrade();

      expect(await write(other, working, "1")).toEqual(answers);
      expect(await customerCare(system, channel(working, b))).toEqual(DEFAULT_CUSTOMER_CARE);
      // Nobody can tell yet whose the old connection was, so a new one stays with the owner.
      await link(me, c);
      expect(await write(me, fresh, "1")).toEqual(leaves);
      expect(await customerCare(system, channel(fresh, c))).toMatchObject({
        replies: "off",
        guide: "",
      });
    });

    it("keeps two business accounts of one owner apart", async () => {
      const [a, b] = bots as [string, string];
      const [shirts, shoes] = [randomUUID(), randomUUID()];
      const [one, two, three] = [randomUUID(), randomUUID(), randomUUID()];
      await link(shirts, a);
      await link(shoes, b);
      await write(shirts, one, "1");
      await save(one, a, { replies: "off" });
      await hand(one, a, "1", true);

      expect(await write(shoes, two, "1")).toEqual(answers);
      await hand(two, b, "1", true);
      await hand(two, b, "1", false);
      await save(two, b, { replies: "review" });
      expect(await write(shirts, one, "1")).toEqual(leaves);
      expect(await customerCare(system, channel(one, a))).toMatchObject({ replies: "off" });
      // Each finds its own again on a new connection.
      expect(await write(shirts, three, "1")).toEqual(leaves);
      expect(await customerCare(system, channel(three, a))).toMatchObject({ replies: "off" });
      expect(await write(shoes, two, "1")).toEqual(answers);
      expect(await customerCare(system, channel(two, b))).toMatchObject({ replies: "review" });
    });

    it("asks once, where they write now, about a new customer nobody has decided on", async () => {
      const [a, b] = bots as [string, string];
      const me = randomUUID();
      const connection = randomUUID();
      await link(me, a);
      expect(await write(me, connection, "1")).toEqual(answers);
      await save(connection, a, { newCustomers: "wait" });
      expect(await write(me, connection, "2")).toEqual(leaves);
      expect(await asked()).toEqual([channel(connection, a).workspaceId]);

      await link(me, b);
      expect(await write(me, connection, "2")).toEqual(leaves);
      expect(await asked()).toEqual([channel(connection, b).workspaceId]);
      // The bot already answered this one before the change.
      expect(await write(me, connection, "1")).toEqual(answers);
      await hand(connection, b, "2", true);
      await link(me, a);
      expect(await write(me, connection, "2")).toEqual(leaves);
      expect(await asked()).toEqual([]);
    });
  });
});
