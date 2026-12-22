import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createAdapterContext,
  idleTrialComputerJob,
  machineCleanupJobKey,
} from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import type { Prisma, ThreadEvents } from "@rakazo/db";
import { asSystem, createDb, provisionMessagingIdentity, runAsTenant } from "@rakazo/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { emulatedInstabox } from "../providers/computer/instabox/instabox-sandbox.test-support.js";
import { InMemoryJobQueue } from "../runs/wakeups/in-memory-job-queue.js";
import { GraphileJobPublisher, migrateJobQueue } from "../runs/wakeups/wakeup.js";
import { LocalAgentHomeStore } from "../storage/home.js";
import { provisionComputer } from "./computer-lifecycle.js";
import { checkpointComputerWorkspace } from "./computer-workspace.js";
import {
  cleanUpIdleTrialComputer,
  createIdleTrialComputerSweeper,
  scheduleIdleTrialComputer,
} from "./idle-trial-computer.js";
import { machineCleanupRecords, retryMachineCleanup } from "./machine-cleanup.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;
const DAY = 86_400_000;
const IDLE_DAYS = 4;
const file = { path: "notes.txt", content: new Uint8Array([0, 10, 255, 42]) };

describePostgres("idle trial computer cleanup (PostgreSQL and provider emulator)", () => {
  const address = `trial-cleanup-${randomUUID()}@example.test`;
  let db: ReturnType<typeof createDb>;
  let prisma: ReturnType<typeof createDb>["prisma"];
  let jobs: GraphileJobPublisher;
  let identity: Awaited<ReturnType<typeof provisionMessagingIdentity>>;
  let computerId: string;
  let dataDir: string;
  let home: LocalAgentHomeStore;
  let emulator: ReturnType<typeof emulatedInstabox>["emulator"];
  let sandbox: ReturnType<ReturnType<typeof emulatedInstabox>["provider"]>;
  let oldRef: string;
  let dueFrom: Date;
  let cleanupKey: string;
  let idleKey: string;
  const events = { append: vi.fn(), publishSpaceChange: vi.fn() } as unknown as ThreadEvents;

  const row = () => prisma.computer.findUniqueOrThrow({ where: { id: computerId } });
  const update = (data: Prisma.ComputerUpdateInput) =>
    prisma.computer.update({ where: { id: computerId }, data });
  const account = (data: Prisma.BillingAccountUpdateInput) =>
    prisma.billingAccount.update({ where: { organizationId: identity.spaceId }, data });
  const deps = () => ({ prisma: db.prisma, home, sandbox, jobs, events, dataDir });
  const context = () => createAdapterContext(identity, identity.botId, "trial-test");
  const tenant = <T>(work: () => Promise<T>) => runAsTenant(identity, work);
  const start = () => tenant(() => provisionComputer(deps(), computerId, context()));
  const cleanup = () => cleanUpIdleTrialComputer(deps(), computerId);
  const runAt = async (key: string) =>
    (
      await db.pool.query<{ run_at: Date }>(
        "SELECT run_at FROM graphile_worker._private_jobs WHERE key = $1",
        [key],
      )
    ).rows[0]?.run_at;
  const resources = { computerAllowanceCents: 100, computerHours: 10, storageGB: 1 };
  async function configure(idleMachineDays?: number) {
    const config = path.join(dataDir, `commerce-${idleMachineDays ?? "disabled"}.json`);
    await writeFile(
      config,
      JSON.stringify({
        benefits: [],
        prepaid: {
          trial: { ...resources, days: 10, referralDays: 1, idleMachineDays },
          standard: { ...resources, monthlyVnd: 200 },
          pro: { ...resources, monthlyVnd: 400 },
        },
      }),
    );
    vi.stubEnv("COMMERCE_CONFIG_PATH", config);
  }

  beforeAll(async () => {
    await migrateJobQueue(process.env.DATABASE_MIGRATION_URL ?? url!);
    db = createDb(url!);
    prisma = asSystem(db.prisma);
    jobs = new GraphileJobPublisher(db.pool, db.prisma);
    identity = await provisionMessagingIdentity(prisma, { provider: "email", address });
    const bot = await prisma.bot.findUniqueOrThrow({ where: { id: identity.botId } });
    computerId = bot.computerId!;
    idleKey = idleTrialComputerJob(computerId, new Date()).replaceKey!;
    await prisma.billingAccount.create({
      data: { organizationId: identity.spaceId, customerId: "trial-cleanup", prepaid: true },
    });
  });

  beforeEach(async () => {
    dataDir = await mkdtemp(path.join(tmpdir(), "idle-trial-computer-"));
    vi.stubEnv("VNBOT_HOSTED_ACCOUNT_SERVICES", "1");
    vi.stubEnv("RAKAZO_DESKTOP_STACK_TOKEN", "");
    await configure(IDLE_DAYS);
    await account({
      prepaid: true,
      status: "trialing",
      paidAt: null,
      trialEndsAt: new Date(Date.now() + DAY),
      currentPeriodEndsAt: new Date(Date.now() + DAY),
    });
    await prisma.computerExecutionLease.deleteMany({ where: { computerId } });
    await prisma.computerRun.deleteMany({ where: { computerId } });
    await prisma.run.deleteMany({ where: { botId: identity.botId } });
    await prisma.billingOrder.deleteMany({ where: { organizationId: identity.spaceId } });
    home = new LocalAgentHomeStore(dataDir);
    const provider = emulatedInstabox(undefined, machineCleanupRecords(jobs));
    emulator = provider.emulator;
    sandbox = provider.provider();
    await update({
      kind: "instabox",
      providerRef: null,
      state: "stopped",
      homeRevision: "empty",
      homeBackupPendingAt: null,
      backupSkippedReason: null,
      homeDiskId: null,
      homeDiskMountTokenId: null,
      ownConnection: false,
      maintenanceId: null,
      restorePending: false,
      runningSince: null,
      controlHolder: "none",
      controlLeaseId: null,
      controlLeaseExpiresAt: null,
    });
    const computer = await start();
    oldRef = computer.providerRef;
    cleanupKey = machineCleanupJobKey("instabox", oldRef);
    await sandbox.writeFile(computer, file, context());
    const { homeKey } = await row();
    const revision = await checkpointComputerWorkspace(home, sandbox, homeKey, computer, context());
    expect(revision).toBeTruthy();
    await sandbox.stop(computer, context());
    expect(await sandbox.isStopped(computer, context())).toBe(true);
    dueFrom = new Date(Date.now() - IDLE_DAYS * DAY - 1_000);
    await update({
      state: "suspended",
      homeRevision: revision,
      homeRevisionAt: new Date(),
      homeBackupPendingAt: null,
      runningSince: null,
      lastInteractionAt: dueFrom,
      controlHolder: "none",
    });
    await prisma.computerRun.updateMany({ where: { computerId }, data: { endedAt: new Date() } });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    if (idleKey) await jobs.cancel(idleKey);
    if (cleanupKey) await jobs.cancel(cleanupKey);
    if (dataDir) await rm(dataDir, { recursive: true, force: true });
  });

  afterAll(async () => {
    if (!db) return;
    await prisma.messagingIdentity.deleteMany({ where: { address } });
    if (identity) {
      await prisma.organization.deleteMany({ where: { id: identity.spaceId } });
      await prisma.user.deleteMany({ where: { id: identity.userId } });
    }
    await jobs.close();
    await db.prisma.$disconnect();
    await db.pool.end();
  });

  async function assertKept() {
    await cleanup();
    expect((await row()).providerRef).toBe(oldRef);
    expect(emulator.computers.has(oldRef)).toBe(true);
    expect(await runAt(cleanupKey)).toBeUndefined();
  }

  it.each(["running", "ended"])(
    "deletes a due %s trial and restores identical bytes",
    async (trial) => {
      if (trial === "ended") {
        const expires = new Date(Date.now() - DAY);
        await account({ trialEndsAt: expires, currentPeriodEndsAt: expires });
      } else {
        await update({ state: "stopped" });
      }
      const { homeRevision } = await row();
      await cleanup();
      expect(await row()).toMatchObject({ state: "stopped", providerRef: null, homeRevision });
      expect(emulator.computers.has(oldRef)).toBe(false);
      expect(await runAt(cleanupKey)).toBeUndefined();
      if (trial === "ended") {
        const extended = new Date(Date.now() + DAY);
        await account({ trialEndsAt: extended, currentPeriodEndsAt: extended });
      }
      const replacement = await start();
      expect(replacement.providerRef).not.toBe(oldRef);
      expect(await sandbox.readFile(replacement, file.path, context())).toEqual(file.content);
    },
  );

  it("schedules from customer use and keeps a machine one day short", async () => {
    const lastUse = new Date(+dueFrom + DAY);
    await update({ lastInteractionAt: lastUse });
    await scheduleIdleTrialComputer(deps(), computerId);
    expect(await runAt(idleKey)).toEqual(new Date(+lastUse + IDLE_DAYS * DAY));
    await assertKept();
  });

  it("recovers a missing due job without treating a checkpoint as activity", async () => {
    await createIdleTrialComputerSweeper(deps())();
    expect(await runAt(idleKey)).toEqual(new Date(+dueFrom + IDLE_DAYS * DAY));
    await cleanup();
    expect(emulator.computers.has(oldRef)).toBe(false);
  });

  it.each<[string, Prisma.ComputerUpdateInput]>([
    ["running", { state: "running" }],
    ["booting", { state: "booting" }],
    ["stopping", { state: "suspending" }],
    ["maintained", { maintenanceId: "update" }],
    ["backup pending", { homeBackupPendingAt: new Date() }],
    ["backup skipped", { backupSkippedReason: "limit" }],
    ["no revision", { homeRevision: "empty" }],
    ["unknown checkpoint time", { homeRevisionAt: null }],
    ["durable disk attached", { homeDiskId: "test-disk" }],
    ["durable disk still mounted", { homeDiskMountTokenId: "test-mount" }],
    ["restore incomplete", { restorePending: true }],
    ["customer-owned provider", { ownConnection: true }],
    ["unknown use", { lastInteractionAt: null }],
    ["user in control", { controlHolder: "user" }],
    ["control lease active", { controlLeaseExpiresAt: new Date(Date.now() + DAY) }],
  ])("keeps a computer when %s", async (_reason, data) => {
    await update(data);
    await assertKept();
  });

  it("keeps a computer if the saved revision is missing from storage", async () => {
    await rm(home.pathFor((await row()).homeKey), { recursive: true });
    await assertKept();
  });

  it("keeps a computer if the provider still reports it running", async () => {
    await emulator.connect(oldRef, true);
    await assertKept();
  });

  it("keeps a stopped computer with an active execution lease", async () => {
    await prisma.computerExecutionLease.create({
      data: {
        computerId,
        botId: identity.botId,
        runId: "test",
        expiresAt: new Date(Date.now() + DAY),
      },
    });
    await assertKept();
  });

  it("keeps a computer while its running stretch is still open", async () => {
    await prisma.computerRun.updateMany({ where: { computerId }, data: { endedAt: null } });
    await assertKept();
  });

  it("keeps a computer with an update queued", async () => {
    await prisma.computerUpdate.create({ data: { computerId, botId: identity.botId } });
    try {
      await assertKept();
    } finally {
      await prisma.computerUpdate.deleteMany({ where: { computerId } });
    }
  });

  it.each(["running", "waiting_takeover"])("keeps a computer with a %s run", async (status) => {
    const { spaceId, userId, botId, threadId } = identity;
    const task = await prisma.task.create({
      data: { spaceId, userId, botId, threadId, prompt: "Test work", status: "running" },
    });
    await prisma.run.create({
      data: { spaceId, userId, botId, threadId, taskId: task.id, status, trigger: "user" },
    });
    await assertKept();
  });

  it.each<[string, Prisma.BillingAccountUpdateInput]>([
    ["paid", { status: "active" }],
    ["previously paid", { paidAt: new Date() }],
    ["not prepaid", { prepaid: false }],
    ["never a trial", { trialEndsAt: null }],
  ])("keeps a computer when the account is %s", async (_reason, data) => {
    await account(data);
    await assertKept();
  });

  it("keeps a computer with a paid order even if the billing account lacks the payment date", async () => {
    await prisma.billingOrder.create({
      data: {
        organizationId: identity.spaceId,
        orderCode: "TEST1234",
        status: "paid",
        amountMinor: 100,
        currency: "vnd",
        tier: "standard",
        interval: "month",
        expiresAt: new Date(),
      },
    });
    await assertKept();
  });

  it("does nothing on self-hosted installations or with the option absent", async () => {
    vi.stubEnv("VNBOT_HOSTED_ACCOUNT_SERVICES", "");
    await assertKept();
    vi.stubEnv("VNBOT_HOSTED_ACCOUNT_SERVICES", "1");
    await configure();
    await scheduleIdleTrialComputer(deps(), computerId);
    expect(await runAt(idleKey)).toBeUndefined();
    await assertKept();
  });

  it("keeps a machine on the desktop stack even when hosted account services are configured", async () => {
    vi.stubEnv("RAKAZO_DESKTOP_STACK_TOKEN", "1");
    await assertKept();
  });

  it("does not detach a machine when the job queue cannot persist the deletion intent", async () => {
    const memory = new InMemoryJobQueue();
    try {
      await cleanUpIdleTrialComputer({ ...deps(), jobs: memory }, computerId);
      expect((await row()).providerRef).toBe(oldRef);
      expect(emulator.computers.has(oldRef)).toBe(true);
    } finally {
      await memory.close();
    }
  });

  it("keeps a machine if a start resumes it during the provider check", async () => {
    const entered = deferred<void>();
    const resumeCheck = deferred<boolean>();
    vi.spyOn(sandbox, "isStopped").mockImplementationOnce(() => {
      entered.resolve();
      return resumeCheck.promise;
    });
    const deleting = cleanup();
    await entered.promise;
    try {
      expect((await start()).providerRef).toBe(oldRef);
    } finally {
      resumeCheck.resolve(true);
      await deleting;
    }
    expect(emulator.computers.has(oldRef)).toBe(true);
    expect((await row()).providerRef).toBe(oldRef);
  });

  it("rechecks billing after a payment comes in during the provider check", async () => {
    const entered = deferred<void>();
    const resumeCheck = deferred<boolean>();
    vi.spyOn(sandbox, "isStopped").mockImplementationOnce(() => {
      entered.resolve();
      return resumeCheck.promise;
    });
    const deleting = cleanup();
    await entered.promise;
    try {
      await account({ status: "active", paidAt: new Date() });
    } finally {
      resumeCheck.resolve(true);
      await deleting;
    }
    expect(emulator.computers.has(oldRef)).toBe(true);
    expect((await row()).providerRef).toBe(oldRef);
  });

  it("restores to a new machine while deletion of the old one is still in progress", async () => {
    const entered = deferred<void>();
    const release = deferred<void>();
    const kill = emulator.kill.bind(emulator);
    vi.spyOn(emulator, "kill").mockImplementationOnce(async (id) => {
      entered.resolve();
      await release.promise;
      return kill(id);
    });
    const deleting = cleanup();
    await entered.promise;
    try {
      expect(await row()).toMatchObject({ state: "stopped", providerRef: null });
      expect(await runAt(cleanupKey)).toBeInstanceOf(Date);
      const replacement = await start();
      expect(replacement.providerRef).not.toBe(oldRef);
      expect(await sandbox.readFile(replacement, file.path, context())).toEqual(file.content);
    } finally {
      release.resolve();
      await deleting;
    }
    expect(emulator.computers.has(oldRef)).toBe(false);
    expect(await runAt(cleanupKey)).toBeUndefined();
  });

  it("retries a start that read the old reference before it was detached", async () => {
    const entered = deferred<void>();
    const release = deferred<boolean>();
    Object.assign(sandbox, {
      ownConnection: vi
        .fn()
        .mockImplementationOnce(() => {
          entered.resolve();
          return release.promise;
        })
        .mockResolvedValue(false),
    });
    const starting = start();
    await entered.promise;
    try {
      await cleanup();
      expect(emulator.computers.has(oldRef)).toBe(false);
    } finally {
      release.resolve(false);
    }
    const replacement = await starting;
    expect(replacement.providerRef).not.toBe(oldRef);
    expect(await sandbox.readFile(replacement, file.path, context())).toEqual(file.content);
  });

  it("keeps a retry record on provider failure and tolerates a crash after provider deletion", async () => {
    vi.spyOn(emulator, "kill").mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(cleanup()).rejects.toThrow("provider unavailable");
    expect(await row()).toMatchObject({ state: "stopped", providerRef: null });
    expect(emulator.computers.has(oldRef)).toBe(true);
    expect(await runAt(cleanupKey)).toBeInstanceOf(Date);
    const machine = { provider: "instabox", machineId: oldRef, homeKey: (await row()).homeKey };
    await retryMachineCleanup(deps(), machine);
    // Simulate the worker dying before acknowledging the durable job.
    expect(emulator.computers.has(oldRef)).toBe(false);
    expect(await runAt(cleanupKey)).toBeInstanceOf(Date);
    await retryMachineCleanup(deps(), machine);
    expect(emulator.computers.has(oldRef)).toBe(false);
    expect((await row()).providerRef).toBeNull();
  });
});
