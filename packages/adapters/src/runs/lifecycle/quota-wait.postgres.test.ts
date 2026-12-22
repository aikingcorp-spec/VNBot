import { randomUUID } from "node:crypto";
import type { JobPublisher, JobQueueOrder } from "@rakazo/adapter-kit";
import type { PrismaClient } from "@rakazo/db";
import {
  asSystem,
  createDb,
  createThreadEvents,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { InMemoryRealtimeFanout } from "../../notifications/realtime.js";
import type { ExecutorDeps } from "../executor/executor-deps.js";
import { RunJobPublisher, RunStarter } from "../wakeups/run-wakeup.js";
import { wakeRun } from "../wakeups/wake-run.js";
import { resumeQuotaWait } from "./quota-wait.js";
import { claimRun, requeueInterruptedRun } from "./run-lifecycle.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

describePostgres("quota wait (PostgreSQL)", () => {
  let db: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let identity: { userId: string; spaceId: string; botId: string; threadId: string };
  const address = `dispatch-${randomUUID()}@rakazo.test`;
  beforeAll(async () => {
    db = createDb(url!);
    system = asSystem(db.prisma);
    identity = await runAsSystem("quota wait fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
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
  async function createRun(
    data: {
      status?: string;
      wakeAt?: Date;
      leaseExpiresAt?: Date;
      trigger?: string;
      botId?: string;
    } = {},
  ) {
    const { userId, spaceId, botId, threadId } = identity;
    const task = await system.task.create({
      data: { userId, spaceId, botId, threadId, prompt: "fixture", status: "queued" },
    });
    return system.run.create({
      data: {
        userId,
        spaceId,
        botId,
        threadId,
        taskId: task.id,
        trigger: "user",
        status: "queued",
        ...data,
      },
    });
  }
  const background = () =>
    ({
      enqueue: vi.fn(async () => {
        throw new Error("scheduler must not receive chat");
      }),
      cancel: vi.fn(),
      close: vi.fn(),
    }) as unknown as JobPublisher & JobQueueOrder;
  it("keeps a quota wait through duplicate deliveries until the sender switches models", async () => {
    const run = await createRun();
    const starter = new RunStarter(new InMemoryRealtimeFanout());
    const jobs = new RunJobPublisher(system, background(), starter);
    const deps = {
      prisma: system,
      jobs,
      events: createThreadEvents(system),
    } as unknown as ExecutorDeps;
    const read = () => system.run.findUniqueOrThrow({ where: { id: run.id } });
    try {
      const first = await claimRun(deps, run, "worker");
      const bot = await system.bot.findUniqueOrThrow({ where: { id: run.botId } });
      const due = new Date(Date.now() + 7200000);
      expect(
        await requeueInterruptedRun(deps, run.id, "worker", first!.fence, due, { ...run, bot }),
      ).toBe(true);
      await wakeRun(jobs, run.id, { keepExisting: true });
      await resumeQuotaWait(deps, { ...identity, userId: randomUUID() }, run.botId);
      expect((await read()).wakeAt).toEqual(due);
      expect(await claimRun(deps, await read(), "early")).toBeUndefined();
      await runAsTenant(identity, () =>
        resumeQuotaWait({ prisma: db.prisma, jobs }, identity, run.botId),
      );
      expect((await claimRun(deps, await read(), "next"))?.fence).toBeGreaterThan(first!.fence);
    } finally {
      await starter.stop();
      await system.run.update({ where: { id: run.id }, data: { status: "completed" } });
    }
  });

  it("leaves a stopped quota wait cancelled on a model switch", async () => {
    const run = await createRun();
    await system.run.update({
      where: { id: run.id },
      data: { status: "cancelled", checkpoint: "quota" },
    });
    const jobs = background();
    await resumeQuotaWait({ prisma: system, jobs }, identity, run.botId);
    expect(jobs.enqueue).not.toHaveBeenCalled();
    expect(
      await claimRun(
        { prisma: system } as ExecutorDeps,
        await system.run.findUniqueOrThrow({ where: { id: run.id } }),
        "late",
      ),
    ).toBeUndefined();
  });

  it("resumes immediately if the sender switched models while saving the turn", async () => {
    const run = await createRun();
    const bot = await system.bot.findUniqueOrThrow({ where: { id: run.botId } });
    const enqueue = vi.fn(async () => undefined);
    const deps = {
      prisma: system,
      jobs: { enqueue },
      events: createThreadEvents(system),
    } as unknown as ExecutorDeps;
    try {
      const first = await claimRun(deps, run, "worker");
      await system.bot.update({ where: { id: bot.id }, data: { modelId: "replacement" } });
      await resumeQuotaWait(deps, identity, bot.id);
      const due = new Date(Date.now() + 7_200_000);
      expect(
        await requeueInterruptedRun(deps, run.id, "worker", first!.fence, due, { ...run, bot }),
      ).toBe(true);
      const ready = await system.run.findUniqueOrThrow({ where: { id: run.id } });
      expect(ready.checkpoint).toBeNull();
      expect(ready.wakeAt!.getTime()).toBeLessThanOrEqual(Date.now());
      expect(await system.event.count({ where: { runId: run.id, type: "thread.progress" } })).toBe(
        0,
      );
      expect((await claimRun(deps, ready, "next"))?.fence).toBeGreaterThan(first!.fence);
    } finally {
      await system.bot.update({ where: { id: bot.id }, data: { modelId: bot.modelId } });
      await system.run.update({ where: { id: run.id }, data: { status: "completed" } });
    }
  });
});
