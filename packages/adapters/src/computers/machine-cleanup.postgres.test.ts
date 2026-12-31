import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type {
  AdapterContext,
  ComputerRef,
  SandboxProvider,
  UnreferencedMachine,
  UnreferencedMachineRecords,
} from "@rakazo/adapter-kit";
import { computerAllowanceCheckJob, machineCleanupJobKey } from "@rakazo/adapter-kit";
import type { PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  asSystem,
  createDb,
  provisionMessagingIdentity,
  runAsSystem,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { destroyBot } from "../bots/child-bots.js";
import { BoatSandboxProvider } from "../providers/computer/boat/boat-sandbox.js";
import { BoatSimulation } from "../providers/computer/boat/boat-simulation.test-support.js";
import { FakeSandboxProvider } from "../providers/computer/fake/fake-sandbox.js";
import {
  createDeadJobPruner,
  GraphileJobPublisher,
  migrateJobQueue,
} from "../runs/wakeups/wakeup.js";
import { LocalAgentHomeStore } from "../storage/home.js";
import { createIdleComputerSweeper, sleepComputerIfIdle } from "./computer-idle.js";
import { ComputerBusyError, provisionComputer } from "./computer-lifecycle.js";
import { machineCleanupRecords, retryMachineCleanup } from "./machine-cleanup.js";
import { recordUnreferencedMachine } from "./sandbox/sandbox-cleanup.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;

/** The fake provider, recording each machine it creates as a remote provider does. */
class RecordingSandbox extends FakeSandboxProvider {
  readonly deleteMachine = vi.fn(async (machine: UnreferencedMachine) => {
    this.boxes.delete(machine.machineId);
  });
  private readonly records: UnreferencedMachineRecords;

  constructor(records: UnreferencedMachineRecords) {
    super();
    this.records = records;
  }

  override async provision(
    request: { botId: string; homePath: string },
    context: AdapterContext,
  ): Promise<ComputerRef> {
    const ref = await super.provision(request, context);
    if (ref.fresh)
      await recordUnreferencedMachine(this.records, {
        provider: ref.kind,
        machineId: ref.providerRef,
        homeKey: request.botId,
      });
    return ref;
  }
}

describePostgres("machine cleanup (PostgreSQL)", () => {
  const address = `machines-${randomUUID()}@example.test`;
  let db: ReturnType<typeof createDb>;
  let prisma: PrismaClient;
  let jobs: GraphileJobPublisher;
  let identity: Awaited<ReturnType<typeof provisionMessagingIdentity>>;
  let computerId: string;
  let machine: UnreferencedMachine;
  let key: string;
  let dataDir: string;
  let sandbox: RecordingSandbox;

  const row = () => prisma.computer.findUniqueOrThrow({ where: { id: computerId } });
  const queued = async (jobKey = key) =>
    (await db.pool.query("select 1 from graphile_worker._private_jobs where key = $1", [jobKey]))
      .rowCount === 1;
  const cleanup = () => retryMachineCleanup({ prisma: db.prisma, sandbox }, machine);
  // As a run starts it: scoped to its Space, with the queue the deployment uses.
  const start = (provider: SandboxProvider = sandbox) =>
    runAsTenant({ spaceId: identity.spaceId, userId: identity.userId }, () =>
      provisionComputer(
        {
          prisma: db.prisma,
          sandbox: provider,
          home: new LocalAgentHomeStore(dataDir),
          jobs,
          events: { append: vi.fn() } as unknown as ThreadEvents,
          dataDir,
        },
        computerId,
        {
          operationId: "start",
          traceId: "start",
          spaceId: identity.spaceId,
          userId: identity.userId,
          botId: identity.botId,
          signal: new AbortController().signal,
        },
      ),
    );

  beforeAll(async () => {
    await migrateJobQueue(process.env.DATABASE_MIGRATION_URL ?? url!);
    db = createDb(url!);
    prisma = asSystem(db.prisma);
    jobs = new GraphileJobPublisher(db.pool, db.prisma);
  });

  beforeEach(async () => {
    identity = await runAsSystem("machine cleanup fixture", () =>
      provisionMessagingIdentity(db.prisma, { provider: "email", address }),
    );
    const bot = await prisma.bot.findUniqueOrThrow({ where: { id: identity.botId } });
    computerId = bot.computerId!;
    const { homeKey } = await row();
    machine = { provider: "fake", machineId: `fake-${homeKey}`, homeKey };
    key = machineCleanupJobKey(machine.provider, machine.machineId);
    dataDir = await mkdtemp(path.join(tmpdir(), "rakazo-machine-cleanup-"));
    sandbox = new RecordingSandbox(machineCleanupRecords(jobs));
    await prisma.computer.update({
      where: { id: computerId },
      data: { kind: "fake", state: "stopped" },
    });
    await jobs.cancel(key);
  });

  afterEach(async () => {
    vi.useRealTimers();
    sandbox.close();
    await rm(dataDir, { recursive: true, force: true });
    await jobs.cancel(key);
    await jobs.cancel(computerAllowanceCheckJob(computerId).replaceKey!);
    await prisma.messagingIdentity.deleteMany({ where: { address } });
    if (identity) {
      await prisma.organization.deleteMany({ where: { id: identity.spaceId } });
      await prisma.user.deleteMany({ where: { id: identity.userId } });
    }
  });

  afterAll(async () => {
    if (!db) return;
    await jobs.close();
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  it("fences a late create reply and lets the next boot reclaim the machine", async () => {
    const api = new BoatSimulation();
    api.routeTransfers();
    const worker = () =>
      new BoatSandboxProvider(
        {
          apiKey: "test-key",
          unreferencedMachines: machineCleanupRecords(jobs),
        },
        api,
      );
    const where = { id: computerId };
    await prisma.computer.update({ where, data: { kind: "boat" } });
    const gate = api.hold("create", "after");
    const pending = start(worker());
    try {
      await Promise.race([gate.reached, pending]);
      const { pendingCreateKey } = await row();
      expect(pendingCreateKey).toBeTruthy();
      // Simulate another worker releasing an abandoned claim while the reply is delayed.
      await prisma.computer.update({ where, data: { state: "stopped" } });
      gate.release();
      await expect(pending).rejects.toBeInstanceOf(ComputerBusyError);
      expect(await row()).toMatchObject({ pendingCreateKey, providerRef: null, state: "stopped" });
      const ref = await start(worker());
      expect(api.creates).toHaveLength(1);
      expect(await row()).toMatchObject({
        pendingCreateKey: null,
        providerRef: ref.id,
        state: "running",
      });
      expect(await queued(machineCleanupJobKey("boat", ref.id))).toBe(false);
    } finally {
      gate.release();
    }
  });

  it("waits out the start, keeps the machine a computer stores, and deletes one no computer kept", async () => {
    await prisma.computer.update({ where: { id: computerId }, data: { state: "booting" } });
    await expect(cleanup()).rejects.toThrow("still in progress");

    await prisma.computer.update({
      where: { id: computerId },
      data: { state: "running", providerRef: machine.machineId },
    });
    await cleanup();
    expect(sandbox.deleteMachine).not.toHaveBeenCalled();

    await prisma.computer.update({
      where: { id: computerId },
      data: { providerRef: `${machine.machineId}-replacement` },
    });
    await cleanup();
    expect(sandbox.deleteMachine).toHaveBeenCalledWith(machine, expect.any(AbortSignal));
  });

  it("recovers machine deletion after its job exhausts retries past retention", async () => {
    await recordUnreferencedMachine(machineCleanupRecords(jobs), machine);
    sandbox.deleteMachine.mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(cleanup()).rejects.toThrow("provider unavailable");
    await db.pool.query(
      `UPDATE graphile_worker._private_jobs
       SET attempts = max_attempts, run_at = now() - interval '8 days',
           updated_at = now() - interval '8 days'
       WHERE key = $1`,
      [key],
    );
    await createDeadJobPruner(db.pool, { intervalMs: 0 })();
    expect(await queued()).toBe(true);
    const { rows } = await db.pool.query<{ attempts: number }>(
      "SELECT attempts FROM graphile_worker._private_jobs WHERE key = $1",
      [key],
    );
    expect(rows[0]?.attempts).toBe(0);
    await cleanup();
    expect(sandbox.deleteMachine).toHaveBeenLastCalledWith(machine, expect.any(AbortSignal));
  });

  it("leaves no job behind a start that succeeds, and a late job still deletes nothing", async () => {
    // The record is there while the start still runs.
    vi.spyOn(sandbox, "prepare").mockImplementationOnce(async () => {
      expect(await queued()).toBe(true);
    });

    await start();

    expect(await row()).toMatchObject({ state: "running", providerRef: machine.machineId });
    expect(await queued()).toBe(false);

    // A record whose removal was missed: the job reads that a computer stores the machine.
    await recordUnreferencedMachine(machineCleanupRecords(jobs), machine);
    await cleanup();
    expect(sandbox.deleteMachine).not.toHaveBeenCalled();
    expect(sandbox.boxes.has(machine.machineId)).toBe(true);
  });

  it("keeps the job behind a start that fails, and the job finds the machine deleted", async () => {
    vi.spyOn(sandbox, "prepare").mockRejectedValueOnce(new Error("setup failed"));

    await expect(start()).rejects.toThrow("setup failed");

    expect(await row()).toMatchObject({ state: "error", providerRef: null });
    expect(sandbox.boxes.has(machine.machineId)).toBe(false);
    expect(await queued()).toBe(true);
    await cleanup();
    expect(sandbox.deleteMachine).toHaveBeenCalledWith(machine, expect.any(AbortSignal));
  });

  const stopPending = () =>
    sleepComputerIfIdle(
      {
        prisma,
        sandbox,
        jobs,
        home: new LocalAgentHomeStore(dataDir),
        events: { append: vi.fn() } as unknown as ThreadEvents,
      },
      computerId,
      true,
    );
  const stopQueued = async () =>
    (
      await db.pool.query("SELECT 1 FROM graphile_worker._private_jobs WHERE key = $1", [
        computerAllowanceCheckJob(computerId).replaceKey!,
      ])
    ).rowCount === 1;

  it("keeps a durable pause for a failed start without saving a partial restore", async () => {
    vi.spyOn(sandbox, "prepare").mockRejectedValueOnce(new Error("setup failed"));
    vi.spyOn(sandbox, "destroy").mockRejectedValueOnce(new Error("provider deletion failed"));
    await expect(start()).rejects.toThrow();
    expect(await row()).toMatchObject({
      state: "error",
      providerRef: machine.machineId,
      restorePending: true,
    });
    expect(await stopQueued()).toBe(true);
    expect(sandbox.boxes.get(machine.machineId)?.running).toBe(true);
    const stop = vi.spyOn(sandbox, "stop").mockRejectedValueOnce(new Error("offline"));
    await expect(stopPending()).rejects.toThrow();
    expect((await row()).pausePending).toBe(true);
    await stopPending();
    expect(stop).toHaveBeenCalledTimes(2);
    expect(sandbox.boxes.get(machine.machineId)?.running).toBe(false);
    expect(await row()).toMatchObject({
      restorePending: true,
      pausePending: false,
      runningSince: null,
    });
  });

  it("releases an interrupted start only once its claim and execution lease have expired", async () => {
    await prisma.computer.update({
      where: { id: computerId },
      data: { state: "booting", updatedAt: new Date(0) },
    });
    const lease = await prisma.computerExecutionLease.create({
      data: {
        computerId,
        botId: identity.botId,
        runId: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
    await expect(cleanup()).rejects.toThrow("still in progress");
    expect(sandbox.deleteMachine).not.toHaveBeenCalled();
    await prisma.computerExecutionLease.update({
      where: { id: lease.id },
      data: { expiresAt: new Date(0) },
    });
    await cleanup();
    expect(await row()).toMatchObject({ state: "error" });
    expect(sandbox.deleteMachine).toHaveBeenCalledOnce();
  });

  it("waits for a live run even after the boot stamp has aged out", async () => {
    const { spaceId, botId, threadId, userId } = identity;
    await prisma.run.create({
      data: {
        spaceId,
        botId,
        threadId,
        userId,
        prompt: "fixture",
        status: "running",
        trigger: "user",
        leaseExpiresAt: new Date(Date.now() + 60_000),
      },
    });
    await prisma.computer.update({
      where: { id: computerId },
      data: { state: "booting", updatedAt: new Date(0) },
    });
    await createIdleComputerSweeper({ prisma, jobs })();
    await expect(cleanup()).rejects.toThrow("still in progress");
    expect((await row()).state).toBe("booting");
    expect(sandbox.deleteMachine).not.toHaveBeenCalled();
  });

  it("sweeps an interrupted resume and keeps the original disk", async () => {
    await start();
    const disk = sandbox.boxes.get(machine.machineId)!;
    const draft = { content: new TextEncoder().encode("unsaved"), executable: false };
    disk.files.set("draft.txt", draft);
    await prisma.computer.update({
      where: { id: computerId },
      data: { state: "booting", updatedAt: new Date(0) },
    });
    await createIdleComputerSweeper({ prisma, jobs })();
    expect(await stopQueued()).toBe(true);
    await stopPending();
    expect(sandbox.deleteMachine).not.toHaveBeenCalled();
    expect(sandbox.boxes.get(machine.machineId)?.running).toBe(false);
    expect((await row()).providerRef).toBe(machine.machineId);
    expect(sandbox.boxes.get(machine.machineId)?.files.get("draft.txt")).toEqual(draft);
  });

  it("deletes a bot during an outage and removes its dedicated machine when service returns", async () => {
    const bot = await prisma.bot.findUniqueOrThrow({ where: { id: identity.botId } });
    await prisma.computer.update({
      where: { id: computerId },
      data: { scope: "dedicated", scopeKey: `bot:${bot.id}` },
    });
    await start();
    vi.spyOn(sandbox, "destroy").mockRejectedValueOnce(new Error("offline"));
    await destroyBot(
      { prisma, sandbox, jobs, home: new LocalAgentHomeStore(dataDir), dataDir },
      bot,
      {
        operationId: "delete",
        traceId: "delete",
        spaceId: identity.spaceId,
        userId: identity.userId,
        botId: bot.id,
        signal: new AbortController().signal,
      },
      { deleteMemories: true },
    );
    expect(await prisma.bot.findUnique({ where: { id: bot.id } })).toBeNull();
    expect(await prisma.computer.findUnique({ where: { id: computerId } })).toBeNull();
    expect(await queued()).toBe(true);
    await cleanup();
    expect(sandbox.boxes.has(machine.machineId)).toBe(false);
  });

  it("keeps error state on an interrupted reconnect when stopping fails, then suspends on retry", async () => {
    await start();
    await prisma.computer.update({
      where: { id: computerId },
      data: { state: "booting", updatedAt: new Date(0) },
    });
    await createIdleComputerSweeper({ prisma, jobs })();
    expect(await row()).toMatchObject({ state: "error", pausePending: true });

    const stopSpy = vi
      .spyOn(sandbox, "stop")
      .mockRejectedValue(new Error("provider temporarily offline"));
    await expect(stopPending()).rejects.toThrow();
    expect(await row()).toMatchObject({ state: "error", pausePending: true });

    stopSpy.mockRestore();
    await stopPending();
    expect(await row()).toMatchObject({ state: "suspended", pausePending: false });
    expect(sandbox.boxes.get(machine.machineId)?.running).toBe(false);
  });

  it("never removes a team computer when deleting one of its member bots", async () => {
    await start();
    const otherBot = await prisma.bot.create({
      data: {
        spaceId: identity.spaceId,
        userId: identity.userId,
        name: "Other Member",
        color: "test",
        computerId,
        thread: { create: { spaceId: identity.spaceId, userId: identity.userId } },
      },
    });
    await destroyBot(
      { prisma, sandbox, jobs, home: new LocalAgentHomeStore(dataDir), dataDir },
      otherBot,
      {
        operationId: "delete-member",
        traceId: "delete-member",
        spaceId: identity.spaceId,
        userId: identity.userId,
        botId: otherBot.id,
        signal: new AbortController().signal,
      },
      { deleteMemories: true },
    );
    expect(await row()).toMatchObject({ state: "running", providerRef: machine.machineId });
    expect(await queued()).toBe(false);
    expect(sandbox.deleteMachine).not.toHaveBeenCalled();
    expect(sandbox.boxes.get(machine.machineId)?.running).toBe(true);
  });
});
