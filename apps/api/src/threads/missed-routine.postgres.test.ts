import { randomUUID } from "node:crypto";
import { createRunExecutor } from "@rakazo/adapters";
import type { PrismaClient } from "@rakazo/db";
import {
  appendEvent,
  asSystem,
  createDb,
  provisionMessagingIdentity,
  runAsSystem,
  storedMessageBlocks,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { RouterDeps } from "../router.js";
import { sendChoiceOption } from "./thread-choice.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

describePostgres("missed routine choices (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let identity: { userId: string; spaceId: string; botId: string; threadId: string };
  const address = `routine-prompt-${randomUUID()}@rakazo.test`;
  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    const provisioned = await runAsSystem("routine prompt fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
    const { userId, spaceId, botId, threadId } = provisioned;
    identity = { userId, spaceId, botId, threadId };
  });
  afterAll(async () => {
    if (identity) {
      await system.messagingIdentity.deleteMany({ where: { address } });
      await system.organization.deleteMany({ where: { id: identity.spaceId } });
      await system.user.deleteMany({ where: { id: identity.userId } });
    }
    if (db) {
      await db.prisma.$disconnect();
      await db.pool.end();
    }
  });

  function dependencies(hostingMode: "hosted" | "self-hosted") {
    return {
      hostingMode,
      prisma: system,
      jobs: {
        enqueue: async () => undefined,
        cancel: async () => undefined,
        close: async () => undefined,
      },
      events: {
        append: (input: Parameters<typeof appendEvent>[1]) => appendEvent(system, input),
        notify: async () => undefined,
      },
    };
  }

  async function tick(
    mode: "hosted" | "self-hosted",
    threadId = identity.threadId,
    minutes = 20,
    crons = ["0 8 * * *"],
  ) {
    const now = new Date();
    const dueAt = new Date(now.getTime() - minutes * 60_000);
    const routine = await system.routine.create({
      data: {
        ...identity,
        threadId,
        name: "Report",
        prompt: randomUUID(),
        crons:
          crons[0] === "daily" ? [`${dueAt.getUTCMinutes()} ${dueAt.getUTCHours()} * * *`] : crons,
        modelProvider: "fixture",
        modelId: "chosen",
        active: true,
        nextRunAt: dueAt,
      },
    });
    const deps = { ...dependencies(mode), now: () => now };
    const executor = createRunExecutor(deps as unknown as Parameters<typeof createRunExecutor>[0]);
    await executor.wakeRoutine(routine.id, dueAt.toISOString());
    const card = await system.message.findFirst({
      where: { threadId, clientNonce: { startsWith: `routine-missed:${routine.id}:` } },
    });
    const answer = (action: string) =>
      sendChoiceOption(
        deps as unknown as RouterDeps,
        { ...identity, email: address, isDeploymentOwner: false },
        {
          botId: identity.botId,
          messageId: card!.id,
          optionId: `routine-missed-${action}:${routine.id}`,
        },
      );
    return { routine, card, answer, dueAt, executor };
  }
  it("auto-runs hosted, recent, and frequent ticks", async () => {
    for (const [mode, minutes, crons] of [
      ["hosted", 20, ["daily"]],
      ["self-hosted", 14, ["daily"]],
      ["self-hosted", 16, ["*/5 * * * *"]],
    ] as const) {
      const { routine, card } = await tick(mode, identity.threadId, minutes, [...crons]);
      expect(card).toBeNull();
      expect(await system.run.count({ where: { routineId: routine.id } })).toBe(1);
    }
  });
  it("claims the exact group occurrence only once and preserves the model and prompt", async () => {
    const { userId, spaceId, botId } = identity;
    const other = await system.bot.create({
      data: { spaceId, userId, name: "Other", color: "#000000" },
    });
    const group = await system.chatGroup.create({
      data: {
        spaceId,
        userId,
        name: "Team",
        members: { create: [{ botId }, { botId: other.id }] },
      },
    });
    const thread = await system.thread.create({ data: { userId, spaceId, groupId: group.id } });
    const { routine, card, answer, dueAt } = await tick("self-hosted", thread.id, 15, ["daily"]);
    expect(card).toBeTruthy();
    const results = await Promise.all([answer("run"), answer("run")]);
    expect(results.filter((r) => r.alreadySent)).toHaveLength(1);
    const runs = await system.run.findMany({
      where: { routineId: routine.id },
      omit: { prompt: false },
    });
    expect(runs).toMatchObject([
      {
        userId,
        threadId: thread.id,
        trigger: "routine",
        modelPinned: true,
        modelId: "chosen",
        prompt: routine.prompt,
        clientNonce: `routine-timer:${routine.id}:${dueAt.toISOString()}`,
      },
    ]);
    expect(await system.message.count({ where: { threadId: thread.id, role: "user" } })).toBe(0);
  });
  it("keeps just one outstanding question across late wakes and schedule edits", async () => {
    const { routine, executor, answer } = await tick("self-hosted", identity.threadId, 20, [
      "daily",
    ]);
    const nextRunAt = new Date(Date.now() - 30 * 60_000);
    await system.routine.update({
      where: { id: routine.id },
      data: { nextRunAt, prompt: "new instructions" },
    });
    await executor.wakeRoutine(routine.id, nextRunAt.toISOString());
    expect(
      await system.message.count({
        where: {
          threadId: identity.threadId,
          clientNonce: { startsWith: `routine-missed:${routine.id}:` },
        },
      }),
    ).toBe(1);
    await expect(answer("run")).rejects.toThrow(/changed/);
    await answer("skip");
  });
  it("refuses changed or deleted work and settles skip without a run", async () => {
    for (const remove of [false, true]) {
      const { routine, answer, card } = await tick("self-hosted", identity.threadId, 20, ["daily"]);
      const where = { id: routine.id };
      if (remove) await system.routine.delete({ where });
      else await system.routine.update({ where, data: { prompt: "changed" } });
      await expect(answer("run")).rejects.toThrow(/changed/);
      await answer("skip");
      const saved = await system.message.findUniqueOrThrow({ where: { id: card!.id } });
      expect(storedMessageBlocks(saved)).toMatchObject([
        { answerId: `routine-missed-skip:${routine.id}` },
      ]);
      expect(await system.run.count({ where: { routineId: routine.id } })).toBe(0);
    }
  });
});
