import { createHash, randomUUID } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import {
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
  teamChatRunClientNonce,
  teamChatRunFromOwner,
} from "@rakazo/db";
import { MarkdownMemoryStore } from "@rakazo/memory";
import { expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";
import { TeamChatBridge } from "./team-chat-bridge.js";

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
    const channel = new ZaloChannel({ prisma, secrets, jobs, realtime, encryptionKey });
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
    const client = (owner: (typeof shops)[number]) =>
      createRouterClient(router, {
        context: {
          actor: {
            spaceId: owner.spaceId,
            userId: owner.userId,
            email: "shop@example.test",
            isDeploymentOwner: false,
          },
        },
      }).messaging.zalo;
    const rpc = client(shop);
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
      await chat.ambientJob(conversation.id);
      const runs = await prisma.run.findMany({ where: { threadId } });
      expect(runs).toHaveLength(1);
      const run = runs[0]!;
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
      expect((await rpc.list()).connections[0]?.pausedThreadIds).toEqual([threadId]);
      await rpc.setPaused({ connectionId: id, threadId, paused: false });
      await receive("manual", true);
      await receive("resume", false);
      await chat.ambientJob(conversation.id);
      expect(await prisma.run.count({ where: { threadId } })).toBe(2);
      await receive("before-pause", false);
      await rpc.setPaused({ connectionId: id, threadId, paused: true });
      await rpc.setPaused({ connectionId: id, threadId, paused: false });
      await chat.ambientJob(conversation.id);
      expect(await prisma.run.count({ where: { threadId } })).toBe(2);
      const replacement = await prisma.bot.create({
        data: { spaceId: shop.spaceId, userId: shop.userId, name: "Second bot", color: "#123456" },
      });
      await rpc.changeBot({ connectionId: id, botId: replacement.id });
      expect(
        await prisma.externalConversation.findUnique({
          where: { id: conversation.id },
          select: { botId: true },
        }),
      ).toEqual({ botId: replacement.id });
      await rpc.disconnect({ connectionId: id });
      expect(await prisma.messagingInstallation.count({ where: { id } })).toBe(0);
      expect(await prisma.messagingInstallSession.count({ where: { installationId: id } })).toBe(0);
      const oa = new ZaloChannel({ ...channel.deps, origin: "https://shop.example.com" });
      const actor = {
        spaceId: shop.spaceId,
        userId: shop.userId,
        email: "shop@example.test",
        isDeploymentOwner: false,
      };
      const { id: connectionId } = await oa.begin(actor, { way: "oa", botId: shop.botId });
      const setup = await oa.submit(actor, {
        connectionId,
        way: "oa",
        appId: "12",
        appSecret: "example",
        oaSecret: "test",
      });
      const state = new URL(setup.authorizationUrl!).searchParams.get("state");
      const webhook = async (request: Request) =>
        (await oa.surface().handleInstallationWebhook("zalo", connectionId, request))?.status;
      const authorize = (value: string) =>
        webhook(new Request(`${setup.callbackUrl}?code=grant&state=${value}`));
      expect(await authorize("wrong")).toBe(401);
      expect(await authorize(state!)).toBe(200);
      expect(await authorize(state!)).toBe(401);
      await vi.waitFor(
        async () => expect((await rpc.list()).connections[0]?.status).toBe("connected"),
        { timeout: 5000 },
      );
      const post = (self: boolean, forge = false) => {
        const timestamp = Date.now();
        const body = JSON.stringify(
          {
            app_id: "12",
            timestamp,
            event_name: self ? "oa_send_text" : "user_send_text",
            sender: { id: self ? "shop" : "abc" },
            recipient: { id: self ? "abc" : "shop" },
            message: { msg_id: self ? "staff" : "question", text: "Hello" },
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
      expect(await post(false)).toBe(200);
      expect(await post(true)).toBe(200);
      expect((await rpc.list()).connections[0]?.pausedThreadIds).toHaveLength(1);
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
