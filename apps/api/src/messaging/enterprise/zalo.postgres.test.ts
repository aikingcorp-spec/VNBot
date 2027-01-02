// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise
import { createHash, randomUUID } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import {
  createMessagingContextLoader,
  EncryptedSecretStore,
  GraphileJobPublisher,
  InMemoryRealtimeFanout,
  MessagingDelivery,
  migrateJobQueue,
  TeamChat,
  ZaloChannel,
} from "@rakazo/adapters";
import { emulatedChannel } from "@rakazo/adapters/channel-test-support";
import {
  asSystem,
  createDb,
  createThreadEvents,
  provisionMessagingIdentity,
  runAsSystem,
  searchHistory,
  spaceChangesTopic,
  teamChatRunClientNonce,
  teamChatRunFromOwner,
} from "@rakazo/db";
import { MarkdownMemoryStore } from "@rakazo/memory";
import { expect, it, vi } from "vitest";
import type { RouterDeps } from "../../router.js";
import { createRouter } from "../../router.js";
import { TeamChatBridge } from "../team-chat-bridge.js";

const url = process.env.DATABASE_URL;
it.skipIf(!url || !process.env.VERIFY_DATABASE)(
  "recovers the receiver, batches five customer messages, respects takeover, and confines the outbox to its shop",
  async () => {
    await migrateJobQueue(process.env.DATABASE_MIGRATION_URL ?? url!);
    const db = createDb(url!);
    const prisma = asSystem(db.prisma);
    const jobs = new GraphileJobPublisher(db.pool);
    const realtime = new InMemoryRealtimeFanout();
    const encryptionKey = "test-channel-key";
    const secrets = new EncryptedSecretStore(encryptionKey);
    const channel = new ZaloChannel({
      prisma,
      secrets,
      jobs,
      realtime,
      encryptionKey,
      origin: undefined,
    });
    const events = createThreadEvents(prisma, realtime);
    const chat = new TeamChat({
      prisma,
      events,
      jobs,
      ambientDebounceMs: 0,
      isInstallationActive: (id) => channel.isActive(id),
    });
    const messaging = channel.surface();
    const delivery = new MessagingDelivery({
      prisma,
      messaging,
      events,
      jobs,
      artifacts: { get: vi.fn() },
    });
    const router = createRouter({
      prisma,
      events,
      jobs,
      zalo: channel,
      messagingDelivery: delivery,
      env: {},
      memory: new MarkdownMemoryStore(prisma),
      artifacts: { put: vi.fn(), remove: vi.fn() },
      memoryProviders: { resolve: vi.fn(async () => null) },
    } as unknown as RouterDeps);
    const createShop = (prefix: string) =>
      runAsSystem("create channel fixture", () =>
        provisionMessagingIdentity(db.prisma, {
          provider: "email",
          address: `${prefix}-${randomUUID()}@example.test`,
        }),
      );
    const shops = [await createShop("shop"), await createShop("other")] as const;
    const [shop, other] = shops;
    const api = (owner: (typeof shops)[number]) =>
      createRouterClient(router, {
        context: {
          actor: {
            spaceId: owner.spaceId,
            userId: owner.userId,
            email: "shop@example.test",
            isDeploymentOwner: false,
          },
        },
      }).messaging;
    const client = (owner: (typeof shops)[number]) => api(owner).zalo;
    const rpc = client(shop);
    const paused = async () =>
      (await api(shop).customers.list()).flatMap((row) => (row.paused ? [row.id] : []));
    const bridge = new TeamChatBridge({
      prisma,
      teamChat: chat,
      jobs,
      providerId: "zalo",
      botId: shop.botId,
    });

    const stopInbound = await channel.listen(async (botId, message, customer) => {
      expect(botId).toBe(shop.botId);
      await bridge.receive(message, { customer });
    });
    const personal = await rpc.begin({ way: "personal", botId: shop.botId });
    expect(personal.audience).toEqual({ people: "strangers", groups: false });
    const preference = {
      connectionId: personal.id,
      audience: { people: "everyone" as const, groups: true },
    };
    await expect(client(other).setAudience(preference)).rejects.toThrow();
    expect((await rpc.setAudience(preference)).audience).toEqual(preference.audience);
    expect((await rpc.reconnect({ connectionId: personal.id })).audience).toEqual(
      preference.audience,
    );
    await rpc.disconnect({ connectionId: personal.id });
    const worker = emulatedChannel(channel);
    const stop = await worker.start();
    try {
      expect((await rpc.list()).ways).toContainEqual({
        way: "oa",
        unavailableReason: "public_address_required",
      });
      await expect(rpc.begin({ way: "oa", botId: shop.botId })).rejects.toThrow();
      await expect(rpc.begin({ way: "bot", botId: other.botId })).rejects.toThrow();
      const { id } = await rpc.begin({ way: "bot", botId: shop.botId });
      await expect(client(other).disconnect({ connectionId: id })).rejects.toThrow();
      const membership = { spaceId_userId: { spaceId: shop.spaceId, userId: shop.userId } };
      await prisma.spaceMember.update({ where: membership, data: { role: "member" } });
      expect(await rpc.list()).toMatchObject({ canManage: false, connections: [], bots: [] });
      await expect(rpc.disconnect({ connectionId: id })).rejects.toThrow();
      await prisma.spaceMember.update({ where: membership, data: { role: "owner" } });
      await expect(rpc.changeBot({ connectionId: id, botId: other.botId })).rejects.toThrow();
      await rpc.submit({ connectionId: id, way: "bot", token: "1:synthetic" });
      expect(JSON.stringify(await rpc.list())).not.toContain("synthetic");
      const where = { provider: "zalo", workspaceId: `biz:${id}`, externalKey: "user:abc" };
      const conversation = await vi.waitUntil(
        async () => {
          const row = await prisma.externalConversation.findFirst({
            where,
            include: { thread: true, messages: true },
          });
          return row?.messages.length === 5 && row.messages.every((m) => m.threadMessageId)
            ? row
            : undefined;
        },
        { timeout: 12000 },
      );
      expect(worker.launches()).toBe(2);
      expect(conversation.botId).toBe(shop.botId);
      const threadId = conversation.thread!.id;
      const setPaused = (value: boolean) =>
        api(shop).customers.setPaused({ chatId: conversation.id, paused: value });
      await chat.ambientJob(conversation.id);
      const runs = await prisma.run.findMany({ where: { threadId } });
      expect(runs).toHaveLength(1);
      const run = runs[0]!;
      const asked = await prisma.message.findMany({ where: { threadId, role: "user" } });
      expect(JSON.stringify(asked)).toContain("Someone wrote to you on Zalo.");
      expect(
        await createMessagingContextLoader(prisma).customerChannels(
          { id: shop.botId, spaceId: shop.spaceId },
          shop.userId,
        ),
      ).toEqual([{ name: "Zalo Bot", connected: true, answeredBy: null }]);
      const said = async (userId: string) => {
        const own = await prisma.thread.findFirstOrThrow({ where: { botId: shop.botId } });
        const found = await searchHistory(
          prisma,
          {
            threadId: own.id,
            spaceId: shop.spaceId,
            botId: shop.botId,
            allowMyChats: true,
            requesterUserId: userId,
          },
          { query: "Question", scope: "my_chats" },
        );
        return JSON.stringify(found).includes("Question 1");
      };
      expect(await said(shop.userId)).toBe(true);
      expect(await said(other.userId)).toBe(false);
      const trigger = await prisma.externalMessage.findFirstOrThrow({ where: { runId: run.id } });
      await prisma.messagingIdentity.updateMany({
        where: { userId: shop.userId, botId: shop.botId },
        data: { provider: "zalo", address: "abc" },
      });
      expect(
        await teamChatRunFromOwner(prisma, {
          externalConversationId: conversation.id,
          sourceClientNonce: teamChatRunClientNonce("zalo", trigger.providerEventId),
        }),
      ).toBe(false);
      await prisma.run.update({ where: { id: run.id }, data: { status: "completed" } });
      await prisma.message.create({
        data: {
          threadId,
          seq: 100,
          role: "bot",
          botId: shop.botId,
          runId: run.id,
          blocks: [{ kind: "text", text: "Reply" }],
        },
      });
      await runAsSystem("deliver channel reply", () => delivery.deliverRun(run.id));
      await vi.waitFor(
        async () =>
          expect(
            await prisma.messagingOutbound.findFirst({
              where: { threadId: conversation.conversationId },
            }),
          ).toMatchObject({ providerHandle: `${id}:answer`, deliveryStatus: "accepted" }),
        { timeout: 5000 },
      );
      const accepted = await prisma.messagingOutbound.findFirstOrThrow({
        where: { threadId: conversation.conversationId },
      });
      const uncertain = await prisma.messagingOutbound.create({
        data: {
          kind: "team",
          threadId: conversation.conversationId,
          sourceMessageId: accepted.sourceMessageId,
          body: "Unconfirmed",
          status: "sent",
          claimedAt: new Date(),
          idempotencyKey: randomUUID(),
        },
      });
      const send = (out: typeof accepted) =>
        messaging.sendToThread(
          {
            threadId: conversation.conversationId,
            body: out.body,
            idempotencyKey: out.idempotencyKey,
          },
          {
            operationId: `messaging.send:${out.id}`,
            traceId: out.id,
            spaceId: "",
            userId: "",
            signal: AbortSignal.timeout(5000),
          },
        );
      await expect(send(accepted)).resolves.toEqual({ handle: `${id}:answer` });
      await expect(send(uncertain)).rejects.toMatchObject({ permanent: true });
      await expect(send(uncertain)).rejects.toMatchObject({ permanent: true });
      expect(worker.sends()).toBe(2);
      expect(
        await prisma.messagingOutbound.findUnique({ where: { id: uncertain.id } }),
      ).toMatchObject({ deliveryStatus: "unknown" });
      // Its queue job would settle the row; left in flight, it holds the rest of the chat.
      await prisma.messagingOutbound.update({
        where: { id: uncertain.id },
        data: { claimedAt: null, providerHandle: "unconfirmed" },
      });
      const receive = (eventId: string, self: boolean) =>
        bridge.receive(
          {
            eventId,
            workspaceId: where.workspaceId,
            conversationKey: where.externalKey,
            kind: "ambient",
            conversationId: conversation.conversationId,
            senderId: "abc",
            senderName: "Customer",
            content: "message",
            replyThreadId: null,
          },
          { customer: { self, time: new Date() } },
        );
      await receive("manual", true);
      await receive("another", false);
      await chat.ambientJob(conversation.id);
      expect(await prisma.run.count({ where: { threadId } })).toBe(1);
      expect(await paused()).toEqual([conversation.id]);
      await expect(
        api(other).customers.setPaused({ chatId: conversation.id, paused: false }),
      ).rejects.toThrow();
      expect((await setPaused(false)).paused).toBe(false);
      await receive("manual", true);
      await receive("resume", false);
      await chat.ambientJob(conversation.id);
      expect(await prisma.run.count({ where: { threadId } })).toBe(2);
      await receive("before-pause", false);
      await setPaused(true);
      await setPaused(false);
      // The run that was already working when the shop stepped in has nothing left to say.
      const late = await prisma.run.findFirstOrThrow({ where: { threadId, id: { not: run.id } } });
      await prisma.run.update({ where: { id: late.id }, data: { status: "completed" } });
      await prisma.message.create({
        data: {
          threadId,
          seq: 101,
          role: "bot",
          botId: shop.botId,
          runId: late.id,
          blocks: [{ kind: "text", text: "Too late" }],
        },
      });
      await runAsSystem("deliver channel reply", () => delivery.deliverRun(late.id));
      expect(await prisma.messagingOutbound.count({ where: { body: "Too late" } })).toBe(0);
      await chat.ambientJob(conversation.id);
      expect(await prisma.run.count({ where: { threadId } })).toBe(2);
      // A customer who asks a lot is still answered; only a rush no person writes is a loop.
      const replyIds = Array.from({ length: 15 }, () => randomUUID());
      const lastReply = replyIds.at(-1)!;
      await prisma.messagingOutbound.createMany({
        data: replyIds.map((sourceMessageId) => ({
          idempotencyKey: sourceMessageId,
          sourceMessageId,
          kind: "team",
          threadId: conversation.conversationId,
          status: "sent",
          body: "reply",
        })),
      });
      try {
        await prisma.messagingOutbound.updateMany({
          where: { idempotencyKey: lastReply },
          data: { createdAt: new Date(Date.now() - 60 * 60_000) },
        });
        await receive("many-questions", false);
        expect(await paused()).toEqual([]);
        await prisma.messagingOutbound.updateMany({
          where: { idempotencyKey: lastReply },
          data: { createdAt: new Date() },
        });
        await receive("possible-loop", false);
        expect(await paused()).toEqual([conversation.id]);
        await chat.ambientJob(conversation.id);
        expect(await prisma.run.count({ where: { threadId } })).toBe(2);
        await setPaused(false);
        await receive("after-takeover", false);
        expect(await paused()).toEqual([]);
      } finally {
        await prisma.messagingOutbound.deleteMany({ where: { idempotencyKey: { in: replyIds } } });
      }
      // The shop reads and answers its own customers; another shop sees none of it.
      const { customers } = api(shop);
      const chatId = conversation.id;
      expect((await customers.list()).map((row) => row.id)).toEqual([chatId]);
      expect(await api(other).customers.list()).toEqual([]);
      await expect(api(other).customers.messages({ chatId })).rejects.toThrow();
      const own = { chatId, text: "I will check for you", nonce: "reply-1" };
      await expect(api(other).customers.reply(own)).rejects.toThrow();
      const sends = worker.sends();
      expect(await customers.reply(own)).toMatchObject({ id: chatId, paused: true });
      await customers.reply(own);
      await vi.waitFor(() => expect(worker.sends()).toBe(sends + 1), { timeout: 5000 });
      const { messages } = await customers.messages({ chatId });
      expect(messages).toContainEqual(
        expect.objectContaining({
          from: "shop",
          delivery: "sent",
          blocks: [{ kind: "text", text: own.text }],
        }),
      );
      expect(JSON.stringify(messages)).not.toContain("Too late");
      // A staff reply must pass both the outbox and the channel worker during takeover.
      const staff = await createShop("staff");
      const { organizationId } = await prisma.space.findUniqueOrThrow({
        where: { id: shop.spaceId },
      });
      const member = {
        organizationId,
        userId: staff.userId,
        role: "member",
        createdAt: new Date(),
      };
      await prisma.member.create({ data: { id: randomUUID(), ...member } });
      await prisma.spaceMember.upsert({
        where: { spaceId_userId: { spaceId: shop.spaceId, userId: staff.userId } },
        create: { id: randomUUID(), spaceId: shop.spaceId, ...member },
        update: { role: "member" },
      });
      await prisma.bot.update({
        where: { id: shop.botId },
        data: { access: "space", spaceRole: "user", conversationMode: "shared" },
      });
      const teammate = api({ ...staff, spaceId: shop.spaceId }).customers;
      await teammate.reply({ ...own, nonce: "staff-reply" });
      await vi.waitFor(() => expect(worker.sends()).toBe(sends + 2), { timeout: 5000 });
      const staffReply = await prisma.message.findFirstOrThrow({
        where: { threadId, authorUserId: staff.userId, role: "bot" },
        select: { id: true },
      });
      expect(
        (await teammate.messages({ chatId })).messages.find(
          (message) => message.id === staffReply.id,
        ),
      ).toMatchObject({
        from: "shop",
        delivery: "sent",
      });
      // Zalo gives no message id here, so it may or may not have arrived.
      await customers.reply({ chatId, text: "Refused", nonce: "reply-2" });
      expect((await customers.messages({ chatId })).messages).toContainEqual(
        expect.objectContaining({
          delivery: "unknown",
          blocks: [{ kind: "text", text: "Refused" }],
        }),
      );
      expect(new Set(messages.map((row) => row.from))).toEqual(
        new Set(["customer", "bot", "shop"]),
      );
      expect(await customers.setPaused({ chatId, paused: false })).toMatchObject({ paused: false });
      // With the bot off for the account, no run announces a customer's message to an open shop.
      const channelId = `zalo/${where.workspaceId}`;
      await customers.saveCare({ channelId, care: { replies: "off" } });
      const changed = vi.spyOn(channel, "changed");
      const connection = await prisma.messagingInstallation.findUniqueOrThrow({ where: { id } });
      await channel["relay"].send(connection, {
        type: "inbound",
        message: {
          event: "bot-off",
          chat: "abc",
          sender: "abc",
          name: "Customer",
          text: "Still there?",
          self: false,
        },
      });
      expect(
        await prisma.externalMessage.findFirst({
          where: { externalConversationId: chatId, providerEventId: { endsWith: ":bot-off" } },
          select: { status: true, externalConversation: { select: { channelPaused: true } } },
        }),
      ).toEqual({ status: "ignored", externalConversation: { channelPaused: false } });
      expect(changed).toHaveBeenCalledOnce();
      changed.mockRestore();
      await customers.saveCare({ channelId, care: { replies: "auto" } });
      const replacement = await prisma.bot.create({
        data: { spaceId: shop.spaceId, userId: shop.userId, name: "Second bot", color: "#123456" },
      });
      const beforeArchive = await rpc.changeBot({ connectionId: id, botId: replacement.id });
      expect(
        await prisma.externalConversation.findUnique({
          where: { id: conversation.id },
          select: { botId: true },
        }),
      ).toEqual({ botId: replacement.id });
      await prisma.bot.update({ where: { id: replacement.id }, data: { archivedAt: new Date() } });
      expect((await rpc.list()).connections.find((row) => row.id === id)).toMatchObject({
        botId: replacement.id,
        status: "paused",
        lastError: "bot_archived",
      });
      expect(await channel.isActive(id)).toBe(false);
      expect(await rpc.changeBot({ connectionId: id, botId: shop.botId })).toMatchObject({
        botId: shop.botId,
        status: "connected",
        lastError: beforeArchive.lastError,
      });
      await rpc.disconnect({ connectionId: id });
      expect(await prisma.messagingInstallation.count({ where: { id } })).toBe(0);
      expect(await prisma.messagingInstallSession.count({ where: { installationId: id } })).toBe(0);
      const personal = await rpc.begin({ way: "personal", botId: shop.botId });
      const scan = { connectionId: personal.id };
      expect(personal.status).toBe("scan");
      await vi.waitFor(async () => expect(await rpc.pollQr(scan)).toEqual({ state: "expired" }), {
        timeout: 5000,
      });
      expect((await rpc.list()).connections[0]?.status).toBe("scan");
      expect((await rpc.reconnect(scan)).status).toBe("scan");
      await vi.waitFor(
        async () =>
          expect(await rpc.pollQr(scan)).toMatchObject({
            state: "waiting",
            image: expect.any(String),
          }),
        { timeout: 5000 },
      );
      await rpc.disconnect(scan);
      let tunnel: string | undefined;
      const oa = new ZaloChannel({
        ...channel.deps,
        origin: "http://127.0.0.1",
        remoteOrigin: () => tunnel,
      });
      const actor = {
        spaceId: shop.spaceId,
        userId: shop.userId,
        email: "shop@example.test",
        isDeploymentOwner: false,
      };
      await expect(oa.begin(actor, { way: "oa", botId: shop.botId })).rejects.toThrow();
      tunnel = "https://shop.example.com";
      const { id: connectionId } = await oa.begin(actor, { way: "oa", botId: shop.botId });
      const setup = await oa.submit(actor, {
        connectionId,
        way: "oa",
        appId: "12",
        appSecret: "example",
        oaSecret: "test",
      });
      expect(setup.webhookUrl).toBe(`${tunnel}/api/v1/messaging/webhook/zalo/${connectionId}`);
      expect(setup.callbackUrl).toBe(setup.webhookUrl);
      const state = new URL(setup.authorizationUrl!).searchParams.get("state");
      const webhook = async (request: Request) =>
        (await oa.surface().handleInstallationWebhook("zalo", connectionId, request))?.status;
      const authorize = (value: string) =>
        webhook(new Request(`${setup.callbackUrl}?code=grant&state=${value}`));
      const changes: string[] = [];
      const unsubscribe = await realtime.subscribe(spaceChangesTopic(shop.spaceId), (kind) => {
        changes.push(kind);
      });
      expect(await authorize("wrong")).toBe(401);
      expect(changes).toEqual([]);
      expect(await authorize(state!)).toBe(200);
      expect(changes).toContain("integrations");
      await unsubscribe();
      expect(await authorize(state!)).toBe(401);
      await vi.waitFor(
        async () => expect((await rpc.list()).connections[0]?.status).toBe("connected"),
        { timeout: 5000 },
      );
      const post = (self: boolean, forge = false, old = false) => {
        const timestamp = Date.now() - (old ? 120000 : 0);
        const body = JSON.stringify(
          {
            app_id: "12",
            timestamp,
            event_name: self ? "oa_send_text" : "user_send_text",
            sender: { id: self ? "shop" : "abc" },
            recipient: { id: self ? "abc" : "shop" },
            message: { msg_id: old ? "backlog" : self ? "staff" : "question", text: "Hello" },
          },
          null,
          2,
        );
        const signature = createHash("sha256").update(`12${body}${timestamp}test`).digest("hex");
        return webhook(
          new Request(setup.webhookUrl!, {
            method: "POST",
            headers: { "x-zevent-signature": `mac=${signature}` },
            body: forge ? `${body} ` : body,
          }),
        );
      };
      expect(await post(false, true)).toBe(401);
      expect(await post(false, false, true)).toBe(200);
      const backlog = await prisma.externalMessage.findFirstOrThrow({
        where: { providerEventId: `${connectionId}:user:abc:backlog` },
      });
      expect(backlog.threadMessageId).toBeTruthy();
      expect(backlog.status).toBe("ignored");
      expect(await post(false)).toBe(200);
      expect(await post(true)).toBe(200);
      expect(await paused()).toHaveLength(1);
      await rpc.disconnect({ connectionId });
    } finally {
      await stopInbound();
      await stop();
      for (const owner of shops) {
        await prisma.messagingIdentity.deleteMany({ where: { userId: owner.userId } });
        await prisma.organization.deleteMany({ where: { id: owner.spaceId } });
        await prisma.user.deleteMany({ where: { id: owner.userId } });
      }
      await jobs.close();
      await realtime.close();
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  },
  45000,
);
