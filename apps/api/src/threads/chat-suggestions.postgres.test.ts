import { randomUUID } from "node:crypto";
import type { AdapterContext, AgentRuntime } from "@rakazo/adapter-kit";
import type { Actor } from "@rakazo/contracts";
import { abortableDelay } from "@rakazo/core";
import type { Prisma, PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  createRepos,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createChatSuggestions } from "./chat-suggestions.js";

const database = process.env.DATABASE_URL;
const examples = ["Làm bảng gửi sếp", "Tính cả phí giao hàng?"];
const answer = "Chuyến giao hàng trong ngày có hai phương án với thời gian và điều kiện khác nhau.";

describe.skipIf(process.env.VERIFY_DATABASE !== "1" || !database)(
  "chat suggestions (PostgreSQL)",
  () => {
    let db: ReturnType<typeof createDb>;
    let system: PrismaClient;
    let actor: Actor;
    let botId: string;
    let threadId: string;
    let seq = 0;
    const address = `suggestions-${randomUUID()}`;

    beforeAll(async () => {
      db = createDb(database!);
      system = asSystem(db.prisma);
      const { userId, spaceId } = await runAsSystem("test fixture", () =>
        provisionMessagingIdentity(db.prisma, { provider: "test", address }),
      );
      actor = { userId, spaceId, email: "example@example.test", isDeploymentOwner: false };
      const bot = await runAsTenant(actor, () =>
        createRepos(db.prisma).createBot(actor, {
          name: "Mây",
          description: "",
          instructions: "",
          notifyOnFinish: false,
        }),
      );
      botId = bot.id;
      threadId = bot.threadId;
    });

    afterAll(async () => {
      if (!db) return;
      if (actor) {
        await system.messagingIdentity.deleteMany({ where: { provider: "test", address } });
        await system.organization.deleteMany({ where: { id: actor.spaceId } });
        await system.user.deleteMany({ where: { id: actor.userId } });
      }
      await db.prisma.$disconnect();
      await db.pool.end();
    });

    async function exchange(
      options: {
        run?: Partial<Prisma.RunUncheckedCreateInput>;
        blocks?: Prisma.InputJsonValue;
        requestNonce?: string;
      } = {},
    ) {
      const scope = { spaceId: actor.spaceId, userId: actor.userId, botId, threadId };
      const source = await system.message.create({
        data: {
          threadId,
          seq: ++seq,
          role: "user",
          authorUserId: actor.userId,
          clientNonce: options.requestNonce,
          blocks: [{ kind: "text", text: "So sánh phương án giao hàng." }],
          searchTokens: [],
        },
      });
      const task = await system.task.create({
        data: { ...scope, prompt: "Sample", status: "completed" },
      });
      const run = await system.run.create({
        data: {
          ...scope,
          taskId: task.id,
          sourceMessageId: source.id,
          trigger: "user",
          status: "completed",
          ...options.run,
        },
      });
      const message = await system.message.create({
        data: {
          threadId,
          seq: ++seq,
          role: "bot",
          botId,
          runId: run.id,
          blocks: options.blocks ?? [{ kind: "text", text: answer }],
          searchTokens: [],
        },
      });
      return { botId, threadId, messageId: message.id, runId: run.id };
    }

    function service({ timeout = false, hasModel = true } = {}) {
      const runtime = {
        describe: () => ({
          id: "fixture",
          contractVersion: "1",
          adapterVersion: "1",
          capabilities: { streaming: true, compaction: false, tools: true, scripted: true },
        }),
        abort: async () => {},
        async *run(_request, context?: Partial<AdapterContext>) {
          if (timeout) await abortableDelay(500, context?.signal);
          yield { type: "done", text: JSON.stringify(examples) };
        },
      } satisfies AgentRuntime;
      const run = vi.spyOn(runtime, "run");
      const resolveModel = vi.fn(async () =>
        hasModel ? { provider: "sample", id: "small" } : undefined,
      );
      const suggestions = createChatSuggestions({
        prisma: db.prisma,
        events: {},
        runtime,
        resolveModel,
        timeoutMs: timeout ? 150 : undefined,
      });
      return {
        run,
        resolveModel,
        get: (input: Awaited<ReturnType<typeof exchange>>) =>
          runAsTenant(actor, () => suggestions.get(actor, input)),
        feedback: (input: Awaited<ReturnType<typeof exchange>>, used: boolean) =>
          runAsTenant(actor, () => suggestions.feedback(actor, { ...input, used })),
      };
    }

    it("makes one private, tool-free call across two concurrent viewers", async () => {
      const input = await exchange();
      const { get, run } = service();
      const results = await Promise.all([get(input), get(input)]);
      expect(results.filter((messages) => messages.length)).toEqual([examples]);
      expect(run).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          history: [],
          tools: [],
          prompt: expect.stringContaining(answer),
        }),
        expect.objectContaining({ userId: actor.userId }),
      );
      const row = await system.chatSuggestion.findUniqueOrThrow({
        where: { messageId: input.messageId },
      });
      expect(Object.values(row)).not.toContain(examples[0]);
    });

    it.each([
      ["failed", { run: { status: "failed" } }],
      ["stopped", { run: { status: "cancelled" } }],
      ["waiting for input", { run: { status: "waiting_input" } }],
      ["routine", { run: { trigger: "routine" } }],
      ["webhook", { run: { trigger: "webhook" } }],
      ["bot-to-bot", { run: { trigger: "bot_message" } }],
      ["chat-app", { run: { trigger: "messaging" } }],
      ["call", { requestNonce: "call:meeting:live-example" }],
      ["choice", { blocks: [{ kind: "choice", options: [] }] }],
      ["question", { blocks: [{ kind: "text", text: `${answer} Bạn muốn dùng phương án nào?` }] }],
      ["trivial", { blocks: [{ kind: "text", text: "Được nhé." }] }],
    ] satisfies Array<[string, Parameters<typeof exchange>[0]]>)(
      "skips a %s reply",
      async (_label, options) => {
        const input = await exchange(options);
        const { get, resolveModel } = service();
        await expect(get(input)).resolves.toEqual([]);
        expect(resolveModel).not.toHaveBeenCalled();
        if (options?.run?.status === "waiting_input") {
          await system.run.update({ where: { id: input.runId }, data: { status: "cancelled" } });
        }
      },
    );

    it("discards an old reply after the next message and skips a chat with queued work", async () => {
      const earlier = await exchange();
      const input = await exchange();
      const run = await system.run.findUniqueOrThrow({ where: { id: input.runId } });
      await system.run.create({
        data: {
          ...{ spaceId: actor.spaceId, userId: actor.userId, botId, threadId },
          taskId: run.taskId,
          status: "queued",
          trigger: "user",
        },
      });
      const suggestions = service();
      await expect(suggestions.get(earlier)).resolves.toEqual([]);
      await expect(suggestions.get(input)).resolves.toEqual([]);
      expect(suggestions.run).not.toHaveBeenCalled();
      await system.run.deleteMany({ where: { threadId, status: "queued" } });
    });

    it("silently skips when there is no authorized model or the call times out without trying again", async () => {
      const unavailable = await exchange();
      const noModel = service({ hasModel: false });
      await expect(noModel.get(unavailable)).resolves.toEqual([]);
      expect(noModel.run).not.toHaveBeenCalled();
      const slow = await exchange();
      const timed = service({ timeout: true });
      await expect(timed.get(slow)).resolves.toEqual([]);
      await expect(timed.get(slow)).resolves.toEqual([]);
      expect(timed.run).toHaveBeenCalledTimes(1);
    });

    it("stays off when disabled, resets on a tap, and switches off after ten distinct ignored replies", async () => {
      const update = (chatSuggestions: boolean, ignoredChatSuggestions: number) =>
        system.user.update({
          where: { id: actor.userId },
          data: { chatSuggestions, ignoredChatSuggestions },
        });
      const check = () => system.user.findUniqueOrThrow({ where: { id: actor.userId } });
      const suggestions = service();
      await update(false, 0);
      await expect(suggestions.get(await exchange())).resolves.toEqual([]);
      await update(true, 9);
      const used = await exchange();
      expect(await suggestions.get(used)).toEqual(examples);
      await suggestions.feedback(used, true);
      expect(await check()).toMatchObject({ chatSuggestions: true, ignoredChatSuggestions: 0 });
      for (let n = 1; n <= 10; n++) {
        const ignored = await exchange();
        expect(await suggestions.get(ignored)).toEqual(examples);
        expect(await suggestions.feedback(ignored, false)).toEqual({ disabled: n === 10 });
        expect(await suggestions.feedback(ignored, false)).toEqual({ disabled: false });
      }
      expect(await check()).toMatchObject({ chatSuggestions: false, ignoredChatSuggestions: 10 });
      await expect(suggestions.get(await exchange())).resolves.toEqual([]);
      await update(true, 0);
      await expect(suggestions.get(await exchange())).resolves.toEqual(examples);
    });
  },
);
