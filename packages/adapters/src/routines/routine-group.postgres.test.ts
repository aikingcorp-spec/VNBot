import { randomUUID } from "node:crypto";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  createThreadEvents,
  Prisma,
  provisionMessagingIdentity,
  runAsSystem,
} from "@rakazo/db";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MessagingSendError } from "../messaging/chat-sdk-surface.js";
import { writeToCustomer } from "../messaging/customers/enterprise/customer-send.js";
import { MessagingDelivery } from "../messaging/messaging-delivery.js";
import { routineTimerNonce } from "./routine-coalescing.js";
import { groupPostStillAllowed, scheduledGroup } from "./routine-group.js";

const url = process.env.DATABASE_URL;

describe.skipIf(process.env.VERIFY_DATABASE !== "1" || !url)(
  "permission to post to a group (PostgreSQL)",
  () => {
    let db: ReturnType<typeof createDb>;
    let system: PrismaClient;
    let owner: { userId: string; spaceId: string; botId: string; threadId: string };
    let group: { id: string; conversationId: string };
    let installationId: string;
    let routineId: string;
    let runId: string;
    const prompt = "Remember the quote";

    beforeAll(() => {
      db = createDb(url!);
      system = asSystem(db.prisma);
    });
    afterAll(async () => {
      await db?.prisma.$disconnect();
      await db?.pool.end();
    });
    beforeEach(async () => {
      owner = await runAsSystem("group post fixture", () =>
        provisionMessagingIdentity(db.prisma, {
          provider: "telegram",
          address: `group-post-${randomUUID()}@example.test`,
        }),
      );
      const { userId, spaceId, botId, threadId } = owner;
      installationId = randomUUID();
      const workspaceId = `biz:${installationId}`;
      await system.messagingInstallation.create({
        data: {
          id: installationId,
          spaceId,
          userId,
          botId,
          provider: "zalo",
          workspaceId: randomUUID(),
          workspaceName: "Example",
          channelState: "connected",
          ciphertext: "fixture",
        },
      });
      const chat = await system.externalConversation.create({
        data: {
          provider: "zalo",
          workspaceId,
          externalKey: "group:1",
          conversationId: `zalo~${installationId}:biz:group:1`,
          displayName: "Sales",
          channelPaused: false,
          spaceId,
          userId,
          botId,
        },
      });
      await system.thread.create({ data: { spaceId, userId, externalConversationId: chat.id } });
      group = chat;
      const routine = await system.routine.create({
        data: {
          spaceId,
          userId,
          botId,
          threadId,
          name: "Reminder",
          prompt,
          crons: ["0 8 * * *"],
          active: true,
          groupPost: {
            chatId: chat.id,
            conversationId: chat.conversationId,
            installationId,
            name: "Sales",
            report: false,
          },
        },
      });
      routineId = routine.id;
      const run = await system.run.create({
        data: {
          userId,
          spaceId,
          botId,
          threadId,
          status: "running",
          trigger: "routine",
          routineId,
          prompt,
          clientNonce: routineTimerNonce(routineId, "2026-01-01T08:00:00Z"),
        },
      });
      runId = run.id;
    });

    const allowed = () => groupPostStillAllowed(db.prisma as never, runId, group.conversationId);
    const edit = (data: object) => system.routine.update({ where: { id: routineId }, data });

    it("keeps it while the timer only moves on", async () => {
      await edit({ nextRunAt: new Date(), lastRunAt: new Date(), accountFailures: 1 });
      expect(await runAsSystem("check", allowed)).toBe(true);
    });

    const withdrawals: [string, () => Promise<unknown>][] = [
      ["the text is edited", () => edit({ prompt: "Send money" })],
      ["the time is edited", () => edit({ crons: ["* * * * *"] })],
      ["it is turned off", () => edit({ active: false })],
      ["the owner removes the group", () => edit({ groupPost: Prisma.DbNull })],
      [
        "the destination and the text change together",
        () =>
          edit({
            prompt: "x",
            groupPost: {
              chatId: "a",
              conversationId: "b",
              installationId: "c",
              name: "d",
              report: false,
            },
          }),
      ],
      [
        "the text is edited and put back",
        async () => {
          await edit({ prompt: "Send money" });
          await edit({ prompt });
        },
      ],
      ["the routine is deleted", () => system.routine.delete({ where: { id: routineId } })],
      [
        "the bot is archived",
        () => system.bot.update({ where: { id: owner.botId }, data: { archivedAt: new Date() } }),
      ],
      [
        "another bot answers the account",
        async () => {
          const { spaceId, userId } = owner;
          const next = await system.bot.create({
            data: { spaceId, userId, name: "B", color: "#000000" },
          });
          await system.messagingInstallation.update({
            where: { id: installationId },
            data: { botId: next.id },
          });
        },
      ],
      [
        "the account is signed out",
        () =>
          system.messagingInstallation.update({
            where: { id: installationId },
            data: { channelState: "error" },
          }),
      ],
      [
        "the owner is no longer one of the Space's owners",
        () =>
          system.spaceMember.updateMany({
            where: { spaceId: owner.spaceId, userId: owner.userId },
            data: { role: "member" },
          }),
      ],
      [
        "the owner leaves the Space",
        () =>
          system.spaceMember.deleteMany({
            where: { spaceId: owner.spaceId, userId: owner.userId },
          }),
      ],
    ];
    it.each(withdrawals)("ends it when %s", async (_what, withdraw) => {
      expect(await runAsSystem("check", allowed)).toBe(true);
      await withdraw();
      expect(await runAsSystem("check", allowed)).toBe(false);
    });

    it("gives none to a teammate's run, a manual test or an outside event", async () => {
      const run = await system.run.findUniqueOrThrow({ where: { id: runId } });
      const look = (change: object) =>
        runAsSystem("check", () => scheduledGroup(db.prisma as never, { ...run, ...change }));
      expect(await look({})).toMatchObject({ chatId: group.id });
      for (const change of [
        { userId: "teammate" },
        { trigger: "webhook" },
        { trigger: "user" },
        { clientNonce: null },
        { clientNonce: `test:${routineId}` },
      ])
        expect(await look(change)).toBeNull();
    });

    it.each([
      [true, "sends a post kept in the queue once, however often it is asked for"],
      [false, "drops a post kept in the queue when its permission ends"],
    ])("%s: %s", async (kept) => {
      const sent: string[] = [];
      let busy = true;
      const delivery = new MessagingDelivery({
        prisma: db.prisma,
        events: createThreadEvents(db.prisma),
        jobs: { enqueue: vi.fn(), enqueueIn: vi.fn(), cancel: vi.fn(), cancelIn: vi.fn() },
        artifacts: { get: vi.fn() },
        messaging: {
          platforms: () => [
            { provider: "zalo", capabilities: {}, outbound: { maxTextLength: 2000 } },
          ],
          sendToThread: async ({ body }: { body: string }) => {
            if (busy)
              throw new MessagingSendError(new Error("busy"), {
                permanent: false,
                retryAfterMs: 1,
              });
            sent.push(body);
            return { handle: randomUUID() };
          },
        } as never,
      } as never);
      const run = await system.run.findUniqueOrThrow({ where: { id: runId } });
      const actor = { spaceId: owner.spaceId, userId: owner.userId } as never;
      const post = () =>
        runAsSystem("post", () =>
          writeToCustomer({ prisma: db.prisma, delivery }, actor, {
            chatId: group.id,
            text: prompt,
            artifactIds: [],
            nonce: randomUUID(),
            by: "bot",
            timer: run,
          }),
        );
      expect(await post()).toBe("queued");
      const due = () =>
        system.messagingOutbound.updateMany({
          where: { threadId: group.conversationId },
          data: { status: "pending", claimedAt: null },
        });
      busy = false;
      await due();
      if (!kept) await edit({ prompt: "Send money" });
      await runAsSystem("retry", () =>
        delivery.send([{ identityId: null, threadId: group.conversationId }]),
      );
      const rows = await system.messagingOutbound.findMany({
        where: { threadId: group.conversationId },
      });
      expect(sent).toEqual(kept ? [prompt] : []);
      expect(rows.map(({ status }) => status)).toEqual([kept ? "sent" : "failed"]);
      if (!kept) return;
      await Promise.all([post(), post(), post()]);
      expect(sent).toEqual([prompt]);
    });
  },
);
