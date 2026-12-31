import { randomUUID } from "node:crypto";
import {
  asSystem,
  createDb,
  createThreadEvents,
  provisionMessagingIdentity,
  runAsSystem,
} from "@rakazo/db";
import { expect, it, vi } from "vitest";
import { MessagingSendError } from "../messaging/chat-sdk-surface.js";
import { writeToCustomer } from "../messaging/customers/enterprise/customer-send.js";
import { MessagingDelivery } from "../messaging/messaging-delivery.js";
import { routineTimerNonce } from "./routine-coalescing.js";
import { deleteSpentRoutine } from "./routine-end.js";

it.runIf(process.env.VERIFY_DATABASE === "1").each(["final queued post", "consecutive ticks"])(
  "delivers each scheduled group post once for %s",
  async (scenario) => {
    const db = createDb(process.env.DATABASE_URL!, { encryptContent: true });
    const prisma = asSystem(db.prisma);
    const address = `${randomUUID()}@example.test`;
    const { spaceId, userId, botId, threadId } = await runAsSystem("scheduled group fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "telegram", address }),
    );
    const owner = { spaceId, userId, botId };
    try {
      const installationId = randomUUID();
      const workspaceId = `biz:${installationId}`;
      const conversationId = `telegram:${workspaceId}:group:1`;
      await prisma.messagingInstallation.create({
        data: {
          ...owner,
          id: installationId,
          provider: "telegram",
          workspaceId: randomUUID(),
          workspaceName: "Example",
          channelState: "connected",
          ciphertext: "fixture",
        },
      });
      const { id: chatId } = await prisma.externalConversation.create({
        data: {
          ...owner,
          provider: "telegram",
          workspaceId,
          externalKey: "group:1",
          conversationId,
          displayName: "Sales",
          channelPaused: false,
          channelInboundAt: new Date(),
        },
      });
      await prisma.thread.create({ data: { spaceId, userId, externalConversationId: chatId } });
      const events = createThreadEvents(prisma);
      const sent: string[] = [];
      let offline = scenario === "final queued post";
      const delivery = new MessagingDelivery({
        prisma,
        events,
        jobs: { enqueue: vi.fn(), enqueueIn: vi.fn(), cancel: vi.fn(), cancelIn: vi.fn() },
        artifacts: { get: vi.fn() },
        messaging: {
          platforms: () => [
            { provider: "telegram", capabilities: {}, outbound: { maxTextLength: 4000 } },
          ],
          sendToThread: async ({ body }: { body: string }) => {
            if (offline)
              throw new MessagingSendError(new Error("temporary"), {
                permanent: false,
                retryAfterMs: 30000,
              });
            sent.push(body);
            return { handle: randomUUID() };
          },
        } as never,
      });
      const prompt = "Daily report";
      const tick = new Date();
      tick.setUTCMinutes(15 * Math.floor(tick.getUTCMinutes() / 15), 0, 0);
      if (!offline) tick.setUTCMinutes(tick.getUTCMinutes() - 15);
      const { id: routineId } = await prisma.routine.create({
        data: {
          ...owner,
          name: "Report",
          prompt,
          crons: ["*/15 * * * *"],
          active: true,
          lastRunAt: tick,
          nextRunAt: offline ? null : new Date(+tick + 900000),
          endsAt: offline ? new Date(+tick + 600000) : null,
          groupPost: { chatId, conversationId, installationId, name: "Sales", report: false },
        },
      });
      const timer = await prisma.run.create({
        data: {
          ...owner,
          threadId,
          prompt,
          routineId,
          status: "queued",
          trigger: "routine",
          clientNonce: routineTimerNonce(routineId, tick.toISOString()),
        },
      });
      const send = (current = timer) =>
        writeToCustomer(
          { prisma, delivery },
          { ...owner, email: address, isDeploymentOwner: false },
          {
            chatId,
            text: prompt,
            artifactIds: [],
            by: "bot",
            nonce: randomUUID(),
            timer: current,
          },
        );
      if (!offline) {
        await send();
        await prisma.run.update({ where: { id: timer.id }, data: { status: "failed" } });
        const retry = await prisma.run.create({
          data: {
            ...owner,
            threadId,
            prompt,
            routineId,
            status: "queued",
            trigger: "routine",
            retryOfRunId: timer.id,
          },
        });
        await send(retry);
        expect(sent).toEqual([prompt]);
        await prisma.run.update({ where: { id: retry.id }, data: { status: "completed" } });
        // First send recorded ten seconds late. The next scheduled tick runs on time.
        await prisma.messagingOutbound.updateMany({
          where: { threadId: conversationId },
          data: { createdAt: new Date(Date.now() - 890000) },
        });
        const nextTick = new Date(+tick + 900000);
        await prisma.routine.update({
          where: { id: routineId },
          data: { lastRunAt: nextTick, nextRunAt: new Date(+nextTick + 900000) },
        });
        const next = await prisma.run.create({
          data: {
            ...owner,
            threadId,
            prompt,
            routineId,
            status: "queued",
            trigger: "routine",
            clientNonce: routineTimerNonce(routineId, nextTick.toISOString()),
          },
        });
        await send(next);
        expect(sent).toEqual([prompt, prompt]);
        return;
      }
      expect(await send()).toBe("queued");
      const out = await prisma.messagingOutbound.findFirstOrThrow({
        where: { threadId: conversationId },
      });
      expect(out.status).toBe("retry");
      await prisma.run.update({ where: { id: timer.id }, data: { status: "completed" } });
      const spent = { spaceId, userId, routineId };
      expect(await deleteSpentRoutine({ prisma, events }, spent)).toBe(false);
      offline = false;
      await delivery.sendJob(out.id, { number: 1, max: 5 });
      const after = await prisma.messagingOutbound.findUniqueOrThrow({ where: { id: out.id } });
      expect({ status: after.status, sent }).toEqual({ status: "sent", sent: [prompt] });
      expect(await prisma.routine.findUnique({ where: { id: routineId } })).toBeNull();
    } finally {
      await prisma.messagingIdentity.deleteMany({ where: { address } });
      await prisma.organization.deleteMany({ where: { id: spaceId } });
      await prisma.user.deleteMany({ where: { id: userId } });
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  },
  30000,
);
