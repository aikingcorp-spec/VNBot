import { randomBytes } from "node:crypto";
import { createRouterClient } from "@orpc/server";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { asSystem, createDb, createThreadEvents } from "@rakazo/db";
import { MarkdownMemoryStore } from "@rakazo/memory";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { RouterDeps } from "../router.js";
import { createRouter } from "../router.js";

// The runtime login applies row-level security as a deployment does; the owner login seeds.
const runtimeUrl = process.env.DATABASE_URL;
const migrationUrl = process.env.DATABASE_MIGRATION_URL;
const enabled =
  process.env.VERIFY_DATABASE && runtimeUrl && migrationUrl && runtimeUrl !== migrationUrl;

const PROMPT = "Summarize the example feed.";

describe.skipIf(!enabled)("Run now (API, PostgreSQL)", () => {
  const suffix = randomBytes(4).toString("hex");
  const organizationId = `run-now-org-${suffix}`;
  const spaceId = `run-now-space-${suffix}`;
  const botId = `run-now-bot-${suffix}`;
  const ada = `run-now-ada-${suffix}`;
  const bob = `run-now-bob-${suffix}`;
  let owner: ReturnType<typeof createDb>;
  let app: ReturnType<typeof createDb>;
  let system: PrismaClient;
  let threadId: string;
  let routineId: string;

  const client = (userId = ada) => {
    const { routines } = createRouterClient(
      createRouter({
        prisma: app.prisma,
        env: {},
        events: createThreadEvents(app.prisma),
        memory: new MarkdownMemoryStore(app.prisma),
        jobs: { enqueue: vi.fn(), cancel: vi.fn() },
      } as unknown as RouterDeps),
      {
        context: {
          actor: {
            spaceId,
            userId,
            email: `${userId}@rakazo.test`,
            isDeploymentOwner: false,
          } satisfies Actor,
        },
      },
    );
    return routines;
  };
  const runNow = async (userId = ada, clientNonce?: string) => {
    const routines = client(userId);
    return (await routines.testRun({ routineId, clientNonce })).runId;
  };
  const runCount = () => system.run.count({ where: { routineId } });

  beforeAll(async () => {
    owner = createDb(migrationUrl!);
    app = createDb(runtimeUrl!, { poolMax: 4 });
    system = asSystem(owner.prisma);
    const createdAt = new Date();
    await system.organization.create({
      data: { id: organizationId, name: "Team", slug: organizationId, createdAt },
    });
    await system.space.create({ data: { id: spaceId, organizationId, name: "Team" } });
    for (const [userId, role] of [
      [ada, "owner"],
      [bob, "member"],
    ] as const) {
      await system.user.create({
        data: { id: userId, name: userId, email: `${userId}@rakazo.test`, emailVerified: true },
      });
      await system.member.create({
        data: { id: `${userId}-member`, organizationId, userId, role, createdAt },
      });
      await system.spaceMember.upsert({
        where: { spaceId_userId: { spaceId, userId } },
        create: { id: `${userId}-space`, spaceId, organizationId, userId, role, createdAt },
        update: { role },
      });
    }
    await system.bot.create({
      data: { id: botId, spaceId, userId: ada, name: "Scout", color: "#000" },
    });
    threadId = (await system.thread.create({ data: { spaceId, botId, userId: ada } })).id;
  });

  beforeEach(async () => {
    const routine = await system.routine.create({
      data: { spaceId, botId, userId: ada, name: "Digest", prompt: PROMPT, crons: ["0 9 * * 1"] },
    });
    routineId = routine.id;
  });

  const listed = async (userId = ada) =>
    (await client(userId).list({ botId })).find((row) => row.id === routineId);
  it("hides a closed private chat's schedule from others and explains it to its creator", async () => {
    await system.routine.update({
      where: { id: routineId },
      data: { memberUserId: ada, active: true, nextRunAt: new Date() },
    });
    expect(await listed()).toMatchObject({ reason: "private_chat", nextRunAt: null });
    expect(await listed(bob)).toBeUndefined();
  });

  it("resumes showing the shared schedule when its creator regains access", async () => {
    const nextRunAt = new Date();
    await system.routine.update({
      where: { id: routineId },
      data: { userId: bob, active: true, nextRunAt },
    });
    await system.bot.update({ where: { id: botId }, data: { access: "selected" } });
    try {
      expect(await listed()).toMatchObject({ reason: "creator_access", nextRunAt: null });
      await system.botMember.create({ data: { botId, spaceId, userId: bob, role: "user" } });
      expect((await listed())?.nextRunAt).toBe(nextRunAt.toISOString());
    } finally {
      await system.botMember.deleteMany({ where: { botId, userId: bob } });
      await system.bot.update({ where: { id: botId }, data: { access: "space" } });
    }
  });

  it("does not report revoked permission when the owner removes the group", async () => {
    await system.routine.update({
      where: { id: routineId },
      data: {
        groupPost: {
          chatId: "a",
          conversationId: "b",
          installationId: "c",
          name: "Outside",
          report: false,
        },
      },
    });
    await client().update({ routineId, removeGroup: true, name: "Updated digest" });
    const result = await listed();
    expect(result).toBeDefined();
    expect(result?.groupPosting).toBeUndefined();
    expect(result?.reason).toBeUndefined();
  });

  it("warns before a switch and remembers revoked posting without naming the group to teammates", async () => {
    await system.routine.update({
      where: { id: routineId },
      data: {
        active: true,
        groupPost: {
          chatId: "a",
          conversationId: "b",
          installationId: "c",
          name: "Outside",
          report: false,
        },
      },
    });
    expect(await listed(bob)).toMatchObject({ groupPosting: true });
    expect((await listed(bob))?.postToGroup).toBeUndefined();
    await system.routine.update({ where: { id: routineId }, data: { active: false } });
    await system.routine.update({ where: { id: routineId }, data: { active: true } });
    expect(await listed()).toMatchObject({ reason: "group_permission" });
    expect((await listed())?.postToGroup).toBeUndefined();
    expect((await listed(bob))?.reason).toBeUndefined();
  });

  it("shows an automatic pause only to the owner until reactivation", async () => {
    await system.routine.update({
      where: { id: routineId },
      data: { active: false, failurePaused: true },
    });
    expect((await listed())?.reason).toBe("failure");
    expect((await listed(bob))?.reason).toBeUndefined();
    await system.routine.update({ where: { id: routineId }, data: { active: true } });
    expect((await listed())?.reason).toBeUndefined();
  });

  afterAll(async () => {
    if (!owner) return;
    await system.space.deleteMany({ where: { id: spaceId } });
    await system.user.deleteMany({ where: { id: { in: [ada, bob] } } });
    await system.organization.deleteMany({ where: { id: organizationId } });
    await owner.prisma.$disconnect();
    await owner.pool.end();
    await app.prisma.$disconnect();
    await app.pool.end();
  });

  it("starts one run for nine presses in a row", async () => {
    const runIds = new Set<string>();
    for (let press = 0; press < 9; press += 1) runIds.add(await runNow());
    expect(await runCount()).toBe(1);
    expect(runIds.size).toBe(1);
  });

  it("starts one run for nine presses at once", async () => {
    const runIds = await Promise.all(Array.from({ length: 9 }, () => runNow()));
    expect(await runCount()).toBe(1);
    expect(new Set(runIds).size).toBe(1);
  });

  it.each(["completed", "waiting_input"])(
    "starts a new run once the earlier one is %s",
    async (status) => {
      const runId = await runNow();
      await system.run.update({ where: { id: runId }, data: { status } });
      expect(await runNow()).not.toBe(runId);
    },
  );

  it.each([
    { prompt: "Summarize the other feed." },
    { modelProvider: "example", modelId: "example-model" },
  ])("starts a new run after the routine changed: %o", async (data) => {
    const runId = await runNow();
    await system.routine.update({ where: { id: routineId }, data });
    const changed = await runNow();
    expect(changed).not.toBe(runId);
    expect(await runNow()).toBe(changed);
  });

  it("returns the working run after a backup model took over", async () => {
    const model = { modelProvider: "example", modelId: "example-model" };
    await system.routine.update({ where: { id: routineId }, data: model });
    const runId = await runNow();
    await system.run.update({ where: { id: runId }, data: { modelId: "example-backup" } });
    expect(await runNow()).toBe(runId);
    await system.routine.update({ where: { id: routineId }, data: { modelId: "example-other" } });
    expect(await runNow()).not.toBe(runId);
  });

  it("gives a request id its own run, even when repeated after that run finished", async () => {
    const working = await runNow();
    const own = await runNow(ada, "request-1");
    expect(own).not.toBe(working);
    await system.run.update({ where: { id: own }, data: { status: "completed" } });
    expect(await runNow(ada, "request-1")).toBe(own);
  });

  it("does not return a scheduled run or another member's", async () => {
    const work = { spaceId, botId, threadId, userId: ada, status: "running" };
    const scheduled = await system.run.create({
      data: { ...work, prompt: PROMPT, trigger: "routine", routineId },
    });
    const bobs = await runNow(bob);
    const mine = await runNow();
    expect(new Set([scheduled.id, bobs, mine]).size).toBe(3);
  });
});
