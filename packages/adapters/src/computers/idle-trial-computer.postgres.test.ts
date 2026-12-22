import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createAdapterContext, machineCleanupJobKey } from "@rakazo/adapter-kit";
import type { Prisma, ThreadEvents } from "@rakazo/db";
import {
  asSystem,
  createDb,
  LocalKeyProvider,
  provisionMessagingIdentity,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { emulatedInstabox } from "../providers/computer/instabox/instabox-sandbox.test-support.js";
import { createBackgroundJobHandlers } from "../runs/wakeups/background-job-handlers.js";
import { GraphileJobPublisher, migrateJobQueue } from "../runs/wakeups/wakeup.js";
import { LocalAgentHomeStore } from "../storage/home.js";
import { ObjectAgentHomeStore, PrismaAgentHomeRecords } from "../storage/home-object-store.js";
import { MemoryObjectStorage } from "../storage/object-storage.test-support.js";
import { sleepComputerIfIdle } from "./computer-idle.js";
import { provisionComputer } from "./computer-lifecycle.js";
import { performComputerUpdate, queueComputerUpdate } from "./computer-update.js";
import { checkpointComputerWorkspace } from "./computer-workspace.js";
import { machineCleanupRecords } from "./machine-cleanup.js";
import { toComputerRef } from "./screens/computer-support.js";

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
  const cleanup = () =>
    createBackgroundJobHandlers(
      deps() as unknown as Parameters<typeof createBackgroundJobHandlers>[0],
    )["computer.idle-trial-cleanup"]({ computerId });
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
    db = createDb(url!, {
      keyProvider: new LocalKeyProvider([{ id: "trial-test", key: randomBytes(32) }]),
    });
    prisma = asSystem(db.prisma);
    jobs = new GraphileJobPublisher(db.pool, db.prisma);
    identity = await provisionMessagingIdentity(prisma, { provider: "email", address });
    const bot = await prisma.bot.findUniqueOrThrow({ where: { id: identity.botId } });
    computerId = bot.computerId!;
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

  it.each(["running", "ended"])("preserves the original files in a due %s trial", async (trial) => {
    if (trial === "ended") {
      const expires = new Date(Date.now() - DAY);
      await account({ trialEndsAt: expires, currentPeriodEndsAt: expires });
    }
    await assertKept();
    if (trial === "ended") {
      const extended = new Date(Date.now() + DAY);
      await account({ trialEndsAt: extended, currentPeriodEndsAt: extended });
    }
    const resumed = await start();
    expect(resumed.providerRef).toBe(oldRef);
    expect(await sandbox.readFile(resumed, file.path, context())).toEqual(file.content);
  });

  it("keeps the backup pending after the automatic stop saves a portable checkpoint", async () => {
    await start();
    await update({ updatedAt: dueFrom, controlHolder: "none" });
    Object.assign(sandbox, { inspectBackgroundWork: async () => "idle" });
    const lateFile = { path: "late-background.txt", content: new Uint8Array([19, 21]) };
    const stop = sandbox.stop.bind(sandbox);
    vi.spyOn(sandbox, "stop").mockImplementationOnce(async (ref, ctx) => {
      await sandbox.writeFile(ref, lateFile, ctx);
      return stop(ref, ctx);
    });
    await tenant(() => sleepComputerIfIdle(deps(), computerId));
    expect(await row()).toMatchObject({
      state: "suspended",
      providerRef: oldRef,
      homeBackupPendingAt: expect.any(Date),
      homeRevisionAt: expect.any(Date),
    });
    const { homeKey } = await row();
    await expect(home.readFile(homeKey, lateFile.path, context())).rejects.toMatchObject({
      code: "ENOENT",
    });
    await assertKept();
    const resumed = await start();
    expect(await sandbox.readFile(resumed, lateFile.path, context())).toEqual(lateFile.content);
  });

  it("keeps a computer if its local revision marker outlived a deleted file", async () => {
    const { homeKey, homeRevision } = await row();
    await rm(path.join(home.pathFor(homeKey), file.path));
    expect(await home.hasLocalRevision(homeKey, homeRevision)).toBe(true);
    await assertKept();
  });

  it("keeps a computer when a customer log was left out of the checkpoint", async () => {
    const ref = await start();
    const log = { path: "customer.log", content: new Uint8Array([12, 34]) };
    await sandbox.writeFile(ref, log, context());
    const { homeKey } = await row();
    const revision = await checkpointComputerWorkspace(home, sandbox, homeKey, ref, context());
    expect(await home.list(homeKey, ".", context())).not.toContainEqual(
      expect.objectContaining({ path: log.path }),
    );
    await sandbox.stop(ref, context());
    await update({
      state: "suspended",
      homeRevision: revision,
      homeRevisionAt: new Date(),
      homeBackupPendingAt: null,
      runningSince: null,
      lastInteractionAt: dueFrom,
    });
    await prisma.computerRun.updateMany({ where: { computerId }, data: { endedAt: new Date() } });
    await assertKept();
    const resumed = await start();
    expect(await sandbox.readFile(resumed, log.path, context())).toEqual(log.content);
  });

  it("keeps a machine resumed at the provider after a stopped status read", async () => {
    const ref = toComputerRef(await row());
    const checkedStopped = await sandbox.isStopped(ref, context());
    expect(checkedStopped).toBe(true);
    await emulator.connect(oldRef, true);
    vi.spyOn(sandbox, "isStopped").mockResolvedValueOnce(checkedStopped);
    await assertKept();
    expect(await sandbox.isRunning(ref, context())).toBe(true);
  });

  it("preserves an ordinary file written by the resumed guest after the saved revision is verified", async () => {
    const storage = new MemoryObjectStorage();
    const records = new PrismaAgentHomeRecords(db.prisma, db.contentKeys);
    const reader = new ObjectAgentHomeStore(path.join(dataDir, "other-host"), storage, records);
    home = new ObjectAgentHomeStore(dataDir, storage, records);
    const stopped = await row();
    const queued = await tenant(() => queueComputerUpdate(deps(), computerId, identity.botId));
    const maintenance = createAdapterContext(identity, identity.botId, queued.id);
    const lateFile = { path: "guest-notes.txt", content: new Uint8Array([19, 21]) };
    const destroy = sandbox.destroy.bind(sandbox);
    try {
      expect((await row()).maintenanceId).toBe(queued.id);
      const resumed = await sandbox.provision(
        {
          botId: stopped.homeKey,
          homePath: home.pathFor(stopped.homeKey),
          providerKind: stopped.kind,
          providerRef: oldRef,
          resumeOnly: true,
        },
        maintenance,
      );
      expect(resumed.providerRef).toBe(oldRef);
      vi.spyOn(sandbox, "destroy").mockImplementationOnce(async (ref, ctx) => {
        const saving = await row();
        expect(saving).toMatchObject({
          maintenanceId: queued.id,
          providerRef: oldRef,
          state: "suspending",
        });
        expect(saving.homeRevision).not.toBe(stopped.homeRevision);
        expect(await reader.hasSavedRevision(saving.homeKey, saving.homeRevision)).toBe(true);
        const guest = emulator.computers.get(oldRef)!;
        expect(guest.state).toBe("running");
        // A resumed guest process writes to its own disk without going through an app admission.
        guest.files.set(`/home/user/rakazo-home/${lateFile.path}`, {
          content: lateFile.content,
          mode: 0o644,
        });
        return destroy(ref, ctx);
      });
      await tenant(() => performComputerUpdate(deps(), queued.id));
      expect(await row()).toMatchObject({ maintenanceId: null, providerRef: expect.any(String) });
      expect(emulator.computers.has(oldRef)).toBe(false);
      home = reader;
      const replacement = toComputerRef(await row());
      expect(replacement.providerRef).not.toBe(oldRef);
      expect(await sandbox.readFile(replacement, file.path, context())).toEqual(file.content);
      expect(await sandbox.listFiles(replacement, ".", context())).toContainEqual(
        expect.objectContaining({ path: lateFile.path }),
      );
    } finally {
      await jobs.cancel(`computer.update:${queued.id}`);
    }
  });
});
