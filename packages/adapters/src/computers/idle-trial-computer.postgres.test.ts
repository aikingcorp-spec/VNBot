import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  createAdapterContext,
  machineCleanupJobKey,
  RetryJobLaterError,
} from "@rakazo/adapter-kit";
import { deferred } from "@rakazo/core/test-async";
import type { Prisma, ThreadEvents } from "@rakazo/db";
import {
  asSystem,
  clearAccountIdentity,
  createDb,
  LocalKeyProvider,
  provisionMessagingIdentity,
  runAsTenant,
} from "@rakazo/db";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { emulatedInstabox } from "../providers/computer/instabox/instabox-sandbox.test-support.js";
import { createBackgroundJobHandlers } from "../runs/wakeups/background-job-handlers.js";
import {
  createDeadJobPruner,
  GraphileJobPublisher,
  migrateJobQueue,
} from "../runs/wakeups/wakeup.js";
import type { LocalAgentHomeStore } from "../storage/home.js";
import { ObjectAgentHomeStore, PrismaAgentHomeRecords } from "../storage/home-object-store.js";
import { restoreHomeVersion } from "../storage/home-versions.js";
import { MemoryObjectStorage } from "../storage/object-storage.test-support.js";
import { acquireComputerExecutionLease } from "./computer-execution-lease.js";
import { provisionComputer, replaceComputer } from "./computer-lifecycle.js";
import { IDLE_CLAIM, retryDiskCleanup } from "./computer-snapshots.js";
import { queueComputerUpdate } from "./computer-update.js";
import { checkpointComputerWorkspace } from "./computer-workspace.js";
import { createIdleTrialComputerSweeper } from "./idle-trial-computer.js";
import { machineCleanupRecords } from "./machine-cleanup.js";

const url = process.env.DATABASE_URL;
const describePostgres = process.env.VERIFY_DATABASE === "1" && url ? describe : describe.skip;
const DAY = 86_400_000;
const IDLE_DAYS = 4;
const file = { path: "notes.txt", content: new Uint8Array([0, 10, 255, 42]) };
const late = { path: "guest-notes.txt", content: new Uint8Array([19, 21]) };

describePostgres("idle trial computer cleanup (PostgreSQL and provider emulator)", () => {
  const address = `trial-cleanup-${randomUUID()}@example.test`;
  let db: ReturnType<typeof createDb>;
  let prisma: ReturnType<typeof createDb>["prisma"];
  let jobs: GraphileJobPublisher;
  let identity: Awaited<ReturnType<typeof provisionMessagingIdentity>>;
  let computerId: string;
  let dataDir: string;
  let home: LocalAgentHomeStore;
  let storage: MemoryObjectStorage;
  let emulator: ReturnType<typeof emulatedInstabox>["emulator"];
  let sandbox: ReturnType<ReturnType<typeof emulatedInstabox>["provider"]>;
  let oldRef: string;
  let dueFrom: Date;
  let cleanupKey: string;
  const events = { append: vi.fn(), publishSpaceChange: vi.fn() } as unknown as ThreadEvents;
  const resources = { computerAllowanceCents: 100, computerHours: 10, storageGB: 1 };

  const row = () => prisma.computer.findUniqueOrThrow({ where: { id: computerId } });
  const update = (data: Prisma.ComputerUncheckedUpdateInput) =>
    prisma.computer.update({ where: { id: computerId }, data });
  const account = (data: Prisma.BillingAccountUpdateInput) =>
    prisma.billingAccount.update({ where: { organizationId: identity.spaceId }, data });
  const deps = () => ({ prisma: db.prisma, home, sandbox, jobs, events, dataDir });
  const context = () => createAdapterContext(identity, identity.botId, "trial-test");
  const tenant = <T>(work: () => Promise<T>) => runAsTenant(identity, work);
  const start = () => tenant(() => provisionComputer(deps(), computerId, context()));
  const cleanup = (attempt = 1) =>
    createBackgroundJobHandlers(
      deps() as unknown as Parameters<typeof createBackgroundJobHandlers>[0],
    )["computer.idle-trial-cleanup"]({ computerId }, undefined, { number: attempt, max: 10 });
  const sweep = () => createIdleTrialComputerSweeper({ prisma: db.prisma, jobs })();
  const queued = async (key: string) =>
    (
      await db.pool.query<{ run_at: Date; max_attempts: number }>(
        "SELECT run_at, max_attempts FROM graphile_worker._private_jobs WHERE key = $1",
        [key],
      )
    ).rows[0];
  const jobKey = () => `computer.idle-trial-cleanup:${computerId}`;

  const guest = () => emulator.computers.get(oldRef)!;
  const recoveryKey = () => `computer.idle-trial-recovery:${computerId}`;
  const snapshot = () => [...emulator.snapshots.values()][0]!;
  const disks = async () => (await sandbox.diskSnapshots!("instabox"))!;
  const deleteSaved = async (snapshotId: string) => {
    const key = `computer.disk-cleanup:instabox:${snapshotId}`;
    expect(await queued(key)).toBeDefined();
    await retryDiskCleanup(deps(), { provider: "instabox", snapshotId });
    expect(emulator.snapshots.has(snapshotId)).toBe(false);
    await jobs.cancel(key);
  };

  function objectHome(directory: string) {
    return new ObjectAgentHomeStore(
      directory,
      storage,
      new PrismaAgentHomeRecords(db.prisma, db.contentKeys),
    );
  }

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
    vi.stubEnv("VNBOT_HOSTED_PREPAID", "1");
    vi.stubEnv("RAKAZO_DESKTOP_STACK_TOKEN", "");
    await configure(IDLE_DAYS);
    await account({
      prepaid: true,
      status: "trialing",
      paidAt: null,
      trialEndsAt: new Date(Date.now() + DAY),
      currentPeriodEndsAt: new Date(Date.now() + DAY),
    });
    await prisma.computerUpdate.deleteMany({ where: { computerId } });
    await prisma.computerExecutionLease.deleteMany({ where: { computerId } });
    await prisma.computerRun.deleteMany({ where: { computerId } });
    await prisma.run.deleteMany({ where: { botId: identity.botId } });
    await prisma.billingOrder.deleteMany({ where: { organizationId: identity.spaceId } });
    await prisma.space.update({ where: { id: identity.spaceId }, data: { deletingAt: null } });
    storage = new MemoryObjectStorage();
    home = objectHome(dataDir);
    const provider = emulatedInstabox(undefined, machineCleanupRecords(jobs));
    emulator = provider.emulator;
    sandbox = provider.provider();
    await update({
      kind: "instabox",
      providerRef: null,
      savedDiskRef: null,
      pendingDiskRef: null,
      pendingDiskRevision: null,
      pendingHomeFiles: [],
      pausePending: false,
      state: "stopped",
      homeRevision: "empty",
      // Each test has its own object storage, so the earlier one's saved home goes too.
      homeStorageId: null,
      homeStorageKey: null,
      homeStorageRevision: null,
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
    await sandbox.stop(computer, context());
    dueFrom = new Date(Date.now() - IDLE_DAYS * DAY - 1_000);
    await update({
      state: "suspended",
      homeRevision: revision!,
      homeRevisionAt: new Date(),
      homeBackupPendingAt: null,
      runningSince: null,
      lastInteractionAt: dueFrom,
      controlHolder: "none",
    });
    await prisma.computerRun.updateMany({ where: { computerId }, data: { endedAt: new Date() } });
    vi.mocked(events.append).mockClear();
    emulator.commands.length = 0;
  });

  afterEach(async () => {
    Object.assign(jobs, { durableTransactions: true });
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    for (const key of [cleanupKey, jobKey(), recoveryKey()]) await jobs.cancel(key);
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

  async function createRun(status: "queued" | "running") {
    const owned = {
      spaceId: identity.spaceId,
      userId: identity.userId,
      botId: identity.botId,
    };
    const { id: threadId } = await prisma.thread.findFirstOrThrow({
      where: { botId: identity.botId },
    });
    const task = await prisma.task.create({
      data: { ...owned, threadId, prompt: "Test work", status },
    });
    await prisma.run.create({
      data: { ...owned, threadId, taskId: task.id, status, trigger: "user" },
    });
  }

  /** A cleanup that never claimed the computer. */
  async function assertUntouched() {
    await cleanup();
    expect((await row()).providerRef).toBe(oldRef);
    expect(guest().state).toBe("suspended");
    expect(emulator.snapshots.size).toBe(0);
    expect(await queued(cleanupKey)).toBeUndefined();
  }
  async function assertRestored(...files: Array<typeof file>) {
    const { savedDiskRef, providerRef } = await row();
    expect(savedDiskRef).toBeTruthy();
    expect(providerRef).toBeNull();
    expect(emulator.computers.has(oldRef)).toBe(false);
    home = objectHome(path.join(dataDir, "other-host"));
    const replacement = await start();
    expect(replacement.providerRef).not.toBe(oldRef);
    for (const saved of files)
      expect(await sandbox.readFile(replacement, saved.path, context())).toEqual(
        new Uint8Array(saved.content),
      );
    expect((await row()).savedDiskRef).toBeNull();
    await deleteSaved(savedDiskRef!);
    return replacement;
  }

  it.each(["suspended", "stopped"] as const)(
    "restores both disks from a %s machine with no allowance or activity",
    async (state) => {
      guest().state = state;
      guest().files.set("/usr/local/bin/program", { content: late.content, mode: 0o755 });
      guest().files.set("/data/.logs/hidden", { content: file.content, mode: 0o600 });
      guest().files.set("/data/link", { content: file.content, mode: 0o120777 });
      const before = structuredClone(guest().files);
      const usage = () => prisma.computerRun.findMany({ where: { computerId } });
      const runs = await usage();
      emulator.requests.length = 0;
      await cleanup();
      expect((await row()).lastInteractionAt).toEqual(dueFrom);
      expect(await usage()).toEqual(runs);
      expect(events.append).not.toHaveBeenCalled();
      expect(emulator.commands).toEqual([]);
      expect(emulator.requests.includes(`connect ${oldRef} resume`)).toBe(state === "suspended");
      const ref = await assertRestored(file);
      expect(emulator.computers.get(ref.providerRef)?.files).toEqual(before);
    },
  );

  it("saves an ended never-paid trial even without a workspace checkpoint", async () => {
    await account({
      trialEndsAt: new Date(Date.now() - DAY),
      currentPeriodEndsAt: new Date(Date.now() - DAY),
    });
    await update({ homeRevision: "empty", homeBackupPendingAt: new Date() });
    await cleanup();
    expect((await row()).savedDiskRef).toBe(snapshot().id);
  });

  it("overlays only imported files, leaving newer guest changes intact", async () => {
    const machine = guest();
    const entry = [...machine.files.values()].find(
      (f) => f.content.length === file.content.length,
    )!;
    entry.content = late.content;
    const { homeKey } = await row();
    await tenant(() => home.writeFile(homeKey, "before.txt", "before", context()));
    await cleanup();
    await tenant(() => home.writeFile(homeKey, "after.txt", "after", context()));
    await assertRestored(
      { ...file, content: late.content },
      { path: "before.txt", content: Buffer.from("before") },
      { path: "after.txt", content: Buffer.from("after") },
    );
  });

  it("rechecks a pending save by job and blocks starts, runs and updates while waiting", async () => {
    const api = await disks();
    vi.spyOn(api, "status").mockResolvedValueOnce("pending");
    await cleanup();
    expect(await queued(recoveryKey())).toBeDefined();
    const busy = { name: "ComputerBusyError" };
    await expect(start()).rejects.toMatchObject(busy);
    await expect(
      tenant(() =>
        acquireComputerExecutionLease(db.prisma, {
          computerId,
          botId: identity.botId,
          runId: "other",
        }),
      ),
    ).rejects.toMatchObject(busy);
    await expect(
      tenant(() => queueComputerUpdate(deps(), computerId, identity.botId)),
    ).rejects.toMatchObject(busy);
    await cleanup();
    await assertRestored(file);
  });

  it.each([
    "failed",
    "lost",
    "expired",
    "resumed",
    "changed",
    "payment",
    "run",
    "control",
    "disabled",
  ])("retains the original after %s during a pending save", async (reason) => {
    vi.spyOn(await disks(), "status").mockResolvedValueOnce("pending");
    await cleanup();
    const id = snapshot().id;
    if (reason === "failed") snapshot().status = "failed";
    if (reason === "lost") emulator.snapshots.clear();
    if (reason === "expired") {
      snapshot().status = "pending";
      await update({ updatedAt: new Date(Date.now() - DAY) });
    }
    if (reason === "resumed") await emulator.connect(oldRef, true);
    if (reason === "changed") guest().revision++;
    if (reason === "payment") await account({ paidAt: new Date() });
    if (reason === "run") await createRun("running");
    if (reason === "control") await update({ controlHolder: "user" });
    if (reason === "disabled") await configure();
    await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);
    expect(await row()).toMatchObject({
      providerRef: oldRef,
      maintenanceId: null,
      pendingDiskRef: null,
    });
    expect(guest().state).toBe("stopped");
    await deleteSaved(id);
  });

  it("recovers a running machine despite a failed stop, a payment and disabling cleanup", async () => {
    vi.spyOn(await disks(), "stop")
      .mockRejectedValueOnce(new Error("offline"))
      .mockRejectedValueOnce(new Error("offline"));
    await expect(cleanup()).rejects.toThrow("offline");
    expect(guest().state).toBe("running");
    expect(await queued(recoveryKey())).toBeDefined();
    await account({ paidAt: new Date() });
    await configure();
    await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);
    expect(guest().state).toBe("stopped");
    expect((await row()).maintenanceId).toBeNull();
  });

  it("keeps the disk through failed setup and never falls back to an empty machine", async () => {
    await cleanup();
    const id = snapshot().id;
    vi.spyOn(sandbox, "prepare").mockRejectedValueOnce(new Error("setup failed"));
    await expect(start()).rejects.toThrow("setup failed");
    expect((await row()).savedDiskRef).toBe(id);
    expect(emulator.snapshots.has(id)).toBe(true);
    await assertRestored(file);
  });

  it.each(["account", "organization", "Space", "bot", "retention"])(
    "queues removal on %s deletion",
    async (reason) => {
      const other = await provisionMessagingIdentity(prisma, {
        provider: "email",
        address: `${randomUUID()}@example.test`,
      });
      const bot = await prisma.bot.findUniqueOrThrow({ where: { id: other.botId } });
      guest().state = "stopped";
      const disk = await (await disks()).save(oldRef, randomUUID());
      const id = bot.computerId!;
      await prisma.computer.update({
        where: { id },
        data: { kind: "instabox", savedDiskRef: disk },
      });
      try {
        if (reason === "account")
          await prisma.$transaction((tx) => clearAccountIdentity(tx, other.userId));
        if (reason === "organization")
          await prisma.organization.delete({ where: { id: other.spaceId } });
        if (reason === "Space") await prisma.space.delete({ where: { id: other.spaceId } });
        if (reason === "bot") {
          await prisma.bot.delete({ where: { id: bot.id } });
          await prisma.computer.delete({ where: { id } });
        }
        if (reason === "retention")
          await prisma.computer.update({ where: { id }, data: { savedDiskRef: null } });
        await deleteSaved(disk);
      } finally {
        await prisma.messagingIdentity.deleteMany({ where: { userId: other.userId } });
        await prisma.organization.deleteMany({ where: { id: other.spaceId } });
        await prisma.user.deleteMany({ where: { id: other.userId } });
      }
    },
  );

  it("recovers a save whose reply was lost without touching the source", async () => {
    const api = await disks();
    const save = api.save.bind(api);
    vi.spyOn(api, "save").mockImplementationOnce(async (id, name) => {
      await save(id, name);
      throw new Error("lost response");
    });
    await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);
    const { name } = snapshot();
    expect(await queued(`computer.disk-backup:${name}`)).toBeDefined();
    await retryDiskCleanup(deps(), { provider: "instabox", source: oldRef, saveName: name });
    expect(emulator.snapshots.size).toBe(0);
    expect((await row()).providerRef).toBe(oldRef);
  });

  it("prevents a late resume answer from stopping a machine returned to the customer", async () => {
    const api = await disks();
    const resume = api.resume.bind(api);
    vi.spyOn(api, "resume").mockImplementationOnce(async (id, signal) => {
      await resume(id, signal);
      await update({ maintenanceId: null, state: "running" });
    });
    await expect(cleanup()).rejects.toThrow("Maintenance ended");
    expect(guest().state).toBe("running");
    expect(emulator.snapshots.size).toBe(0);
  });

  it("recovers a machine created before the restore reply was lost", async () => {
    await cleanup();
    const create = emulator.create.bind(emulator);
    vi.spyOn(emulator, "create").mockImplementationOnce(async (...args) => {
      await create(...args);
      throw new Error("lost response");
    });
    await expect(start()).rejects.toThrow("lost response");
    const [id, abandoned] = [...emulator.computers][0]!;
    const restoreTag = abandoned.metadata.restoreTag!;
    expect(await queued(`computer.disk-backup:${restoreTag}`)).toBeDefined();
    await retryDiskCleanup(deps(), {
      provider: "instabox",
      homeKey: (await row()).homeKey,
      restoreTag,
    });
    expect(await queued(machineCleanupJobKey("instabox", id))).toBeDefined();
    await assertRestored(file);
  });

  it("retries imports that commit in the middle of boot", async () => {
    await cleanup();
    const { homeKey } = await row();
    vi.spyOn(sandbox, "prepare").mockImplementationOnce(async () => {
      await home.writeFile(homeKey, "during.txt", "during", context());
    });
    await expect(start()).rejects.toMatchObject({ name: "ComputerBusyError" });
    await assertRestored(file, { path: "during.txt", content: Buffer.from("during") });
  });

  it("keeps a missing saved disk reference instead of starting from a blank image", async () => {
    await cleanup();
    const id = snapshot().id;
    emulator.snapshots.clear();
    await expect(start()).rejects.toThrow();
    expect((await row()).savedDiskRef).toBe(id);
    expect(emulator.computers.size).toBe(0);
  });

  it("reconciles a running machine with no open usage before releasing maintenance", async () => {
    guest().state = "running";
    await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);
    expect(guest().state).toBe("stopped");
    expect((await row()).maintenanceId).toBeNull();
  });

  it.each(["resume", "stop", "save", "status"] as const)(
    "rechecks payment after %s",
    async (step) => {
      const api = await disks();
      const paid = () => account({ paidAt: new Date() });
      if (step === "resume" || step === "stop") {
        const perform = api[step].bind(api);
        vi.spyOn(api, step).mockImplementationOnce(async (id, signal) => {
          await perform(id, signal);
          await paid();
        });
      } else if (step === "save") {
        const perform = api.save.bind(api);
        vi.spyOn(api, "save").mockImplementationOnce(async (...args) => {
          const id = await perform(...args);
          await paid();
          return id;
        });
      } else {
        vi.spyOn(api, "status").mockImplementationOnce(async () => {
          await paid();
          return "ready";
        });
      }
      await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);
      expect(await row()).toMatchObject({ providerRef: oldRef, maintenanceId: null });
      expect(guest().state).toBe("stopped");
      await deleteSaved(snapshot().id);
    },
  );

  it.each(["resume", "stop", "save", "status"] as const)(
    "preserves an in-flight upload arriving after %s",
    async (step) => {
      const api = await disks();
      const upload = async () => {
        const source = await emulator.connect(oldRef, true);
        await source.files.write("/data/upload", late.content, {});
      };
      if (step === "resume" || step === "stop") {
        const perform = api[step].bind(api);
        vi.spyOn(api, step).mockImplementationOnce(async (id, signal) => {
          await perform(id, signal);
          await upload();
        });
      } else if (step === "save") {
        const perform = api.save.bind(api);
        vi.spyOn(api, "save").mockImplementationOnce(async (...args) => {
          const id = await perform(...args);
          await upload();
          return id;
        });
      } else {
        vi.spyOn(api, "status").mockImplementationOnce(async () => {
          await upload();
          return "ready";
        });
      }
      if (step === "resume") {
        await cleanup();
        expect(snapshot().files.get("/data/upload")?.content).toEqual(late.content);
      } else {
        await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);
        expect((await row()).providerRef).toBe(oldRef);
        expect(guest().files.get("/data/upload")?.content).toEqual(late.content);
      }
    },
  );

  it("captures imports committed while saving, without a guest file transfer", async () => {
    const { homeKey } = await row();
    vi.spyOn(await disks(), "status").mockImplementationOnce(async () => {
      await tenant(() => home.writeFile(homeKey, "incoming.txt", "incoming", context()));
      return "ready";
    });
    await cleanup();
    await assertRestored(file, { path: "incoming.txt", content: Buffer.from("incoming") });
  });

  it("applies a changed plan size before setup and retains the disk if resize fails", async () => {
    await cleanup();
    snapshot().spec = { vcpus: 8, memMiB: 16384 };
    emulator.resizeFails = true;
    await expect(start()).rejects.toThrow();
    expect((await row()).savedDiskRef).toBe(snapshot().id);
    emulator.resizeFails = false;
    const restored = await assertRestored(file);
    expect(restored.size).toBe("small");
  });

  it("keeps a disk owned by a computer when an old cleanup request arrives", async () => {
    await cleanup();
    await retryDiskCleanup(deps(), { provider: "instabox", snapshotId: snapshot().id });
    expect(emulator.snapshots.size).toBe(1);
    await assertRestored(file);
  });

  it("declines an unversioned source and releases maintenance", async () => {
    guest().revision = Number.NaN;
    await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);
    expect((await row()).maintenanceId).toBeNull();
    expect(guest().state).toBe("stopped");
    expect(emulator.snapshots.size).toBe(0);
  });

  it("rejects a replacement when the provider cannot confirm the source disk", async () => {
    await cleanup();
    const create = emulator.create.bind(emulator);
    vi.spyOn(emulator, "create").mockImplementationOnce(async (_source, metadata, spec) =>
      create("empty", metadata, spec),
    );
    await expect(start()).rejects.toThrow();
    expect((await row()).savedDiskRef).toBe(snapshot().id);
    await assertRestored(file);
  });

  it("schedules a computer that is not yet due for the day it becomes due", async () => {
    const used = new Date(Date.now() - (IDLE_DAYS - 1) * DAY);
    await update({ lastInteractionAt: used });

    await assertUntouched();

    expect((await queued(jobKey()))!.run_at).toEqual(new Date(used.getTime() + IDLE_DAYS * DAY));
  });

  it("schedules the cleanup when the computer's sleep job finishes", async () => {
    await tenant(() =>
      createBackgroundJobHandlers(
        deps() as unknown as Parameters<typeof createBackgroundJobHandlers>[0],
      )["computer.sleep"]({ computerId }),
    );

    expect((await queued(jobKey()))!.run_at).toEqual(new Date(dueFrom.getTime() + IDLE_DAYS * DAY));
  });

  const hold = async () => {
    await prisma.computerExecutionLease.create({
      data: {
        computerId,
        botId: identity.botId,
        runId: "holding-run",
        fence: 1,
        expiresAt: new Date(Date.now() + 60_000),
      },
    });
  };
  const paidOrder = async () => {
    await prisma.billingOrder.create({
      data: {
        organizationId: identity.spaceId,
        orderCode: randomUUID(),
        status: "paid",
        amountMinor: 100,
        currency: "vnd",
        tier: "standard",
        interval: "month",
        expiresAt: new Date(Date.now() + DAY),
      },
    });
  };

  it.each<[string, () => unknown]>([
    ["has a paying account", () => account({ status: "active" })],
    ["paid once before", () => account({ paidAt: new Date() })],
    ["has a paid order", paidOrder],
    ["is not prepaid", () => account({ prepaid: false })],
    ["never had a trial", () => account({ trialEndsAt: null })],
    [
      "only enables Remote",
      () => {
        vi.stubEnv("VNBOT_HOSTED_PREPAID", "");
        vi.stubEnv("VNBOT_HOSTED_ACCOUNT_SERVICES", "1");
        vi.stubEnv("RAKAZO_REMOTE_ACCESS", "1");
      },
    ],
    ["is self-hosted", () => vi.stubEnv("VNBOT_HOSTED_PREPAID", "")],
    ["is a desktop install", () => vi.stubEnv("RAKAZO_DESKTOP_STACK_TOKEN", "test")],
    ["uses its own provider account", () => update({ ownConnection: true })],
    ["has a provider that cannot snapshot", () => update({ kind: "boat" })],
    ["has no configured days", () => configure()],
    ["has a pending pause", () => update({ pausePending: true })],
    ["is running", () => update({ state: "running" })],
    ["is booting", () => update({ state: "booting" })],
    ["is still accruing time", () => update({ runningSince: new Date() })],
    ["has no recorded use", () => update({ lastInteractionAt: null })],
    ["is restoring", () => update({ restorePending: true })],
    ["keeps its home on a disk", () => update({ homeDiskId: "disk" })],
    ["still holds a disk mount", () => update({ homeDiskMountTokenId: "token" })],
    [
      "has a control lease that has not ended",
      () => update({ controlLeaseExpiresAt: new Date(Date.now() + 60_000) }),
    ],
    [
      "has no queue that survives a crash",
      () => Object.assign(jobs, { durableTransactions: false }),
    ],
    ["is under maintenance", () => update({ maintenanceId: "other-maintenance" })],
    ["is controlled by a person", () => update({ controlHolder: "user" })],
    ["has a live lease", hold],
    ["has a working run", () => createRun("running")],
    [
      "has an open stretch of use",
      () => prisma.computerRun.updateMany({ where: { computerId }, data: { endedAt: null } }),
    ],
    [
      "has a queued update",
      () => prisma.computerUpdate.create({ data: { computerId, botId: identity.botId } }),
    ],
    [
      "is in a Space being deleted",
      () =>
        prisma.space.update({ where: { id: identity.spaceId }, data: { deletingAt: new Date() } }),
    ],
  ])("leaves alone a computer that %s", async (_why, arrange) => {
    await arrange();

    await assertUntouched();
  });

  it("schedules nothing without configured days", async () => {
    await configure();

    await sweep();

    expect(await queued(jobKey())).toBeUndefined();
  });
  it("lets a start that read the old machine wait and restore onto a new one", async () => {
    Object.assign(sandbox, {
      assertProvisionAllowed: vi.fn().mockImplementationOnce(() => cleanup()),
    });

    const replacement = await start();

    expect(replacement.providerRef).not.toBe(oldRef);
    expect(emulator.computers.has(oldRef)).toBe(false);
    expect(await sandbox.readFile(replacement, file.path, context())).toEqual(file.content);
  });

  it("keeps the deletion record when the delete fails, and the record deletes later", async () => {
    vi.spyOn(emulator, "kill").mockRejectedValueOnce(new Error("provider unavailable"));

    await expect(cleanup()).rejects.toThrow("provider unavailable");

    expect((await row()).providerRef).toBeNull();
    expect(emulator.computers.has(oldRef)).toBe(true);
    expect(await queued(cleanupKey)).toBeDefined();
    await createBackgroundJobHandlers(
      deps() as unknown as Parameters<typeof createBackgroundJobHandlers>[0],
    )["computer.machine-cleanup"]({ provider: "instabox", machineId: oldRef });
    await assertRestored(file);
  });

  it("keeps the deletion record when the worker stops before deleting", async () => {
    const reached = deferred<void>();
    const answer = deferred<boolean>();
    vi.spyOn(emulator, "kill").mockImplementationOnce(() => {
      reached.resolve();
      return answer.promise;
    });
    const stopped = cleanup();
    await reached.promise;

    expect((await row()).providerRef).toBeNull();
    expect(await queued(cleanupKey)).toBeDefined();
    await createBackgroundJobHandlers(
      deps() as unknown as Parameters<typeof createBackgroundJobHandlers>[0],
    )["computer.machine-cleanup"]({ provider: "instabox", machineId: oldRef });
    await assertRestored(file);
    // The first delete answers late: the machine is already gone.
    answer.resolve(false);
    await stopped;
  });

  it("runs once when duplicate jobs and the sweep meet", async () => {
    await sweep();
    await sweep();
    expect(await queued(jobKey())).toMatchObject({ max_attempts: 10 });

    await Promise.all([cleanup(), cleanup()]);
    await cleanup();

    expect(emulator.requests.filter((r) => r.startsWith("save ")).length).toBe(1);
    await assertRestored(file);
  });

  async function hookStep(
    step: "resume" | "stop" | "save" | "status",
    afterStep: () => Promise<void>,
  ) {
    const api = await disks();
    if (step === "resume" || step === "stop") {
      const perform = api[step].bind(api);
      vi.spyOn(api, step).mockImplementationOnce(async (id, signal) => {
        await perform(id, signal);
        await afterStep();
      });
      return;
    }
    if (step === "save") {
      const perform = api.save.bind(api);
      vi.spyOn(api, "save").mockImplementationOnce(async (...args) => {
        const id = await perform(...args);
        await afterStep();
        return id;
      });
      return;
    }
    const perform = api.status.bind(api);
    vi.spyOn(api, "status").mockImplementationOnce(async (...args) => {
      const status = await perform(...args);
      await afterStep();
      return status;
    });
  }

  it.each(["stop", "save", "status"] as const)(
    "retains the original when the machine resumes after %s, even if it stops again",
    async (step) => {
      await hookStep(step, async () => {
        const woken = await emulator.connect(oldRef, true);
        if (step !== "stop") await woken.stop();
      });

      await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);

      expect(await row()).toMatchObject({
        providerRef: oldRef,
        maintenanceId: null,
        pendingDiskRef: null,
      });
      expect(guest().state).toBe("stopped");
      if (emulator.snapshots.size > 0) await deleteSaved(snapshot().id);
    },
  );

  it.each(["resume", "stop", "save", "status"] as const)(
    "yields to a queued run arriving after %s, even while the save stays pending",
    async (step) => {
      const api = await disks();
      if (step === "status") {
        vi.spyOn(api, "status").mockImplementationOnce(async () => {
          await createRun("queued");
          return "pending";
        });
      } else {
        await hookStep(step, () => createRun("queued"));
        vi.spyOn(api, "status").mockResolvedValue("pending");
      }

      await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);

      expect(await row()).toMatchObject({
        providerRef: oldRef,
        maintenanceId: null,
        pendingDiskRef: null,
      });
      expect(guest().state).toBe("stopped");
      if (emulator.snapshots.size > 0) await deleteSaved(snapshot().id);
    },
  );

  it.each(["resume", "stop", "save", "status"] as const)(
    "blocks a concurrent start during %s and restores once cleanup finishes",
    async (step) => {
      await hookStep(step, async () => {
        await expect(start()).rejects.toMatchObject({ name: "ComputerBusyError" });
      });

      await cleanup();

      await assertRestored(file);
    },
  );

  it.each(["resume", "stop", "save"] as const)(
    "captures imports committed after %s without waking the guest",
    async (step) => {
      const { homeKey } = await row();
      await hookStep(step, async () => {
        await tenant(() => home.writeFile(homeKey, `import-${step}.txt`, step, context()));
      });
      emulator.requests.length = 0;

      await cleanup();

      expect(emulator.requests.some((r) => r.startsWith("write "))).toBe(false);
      await assertRestored(file, { path: `import-${step}.txt`, content: Buffer.from(step) });
    },
  );

  it.each(["reserve", "resume", "stop"] as const)(
    "recovers a worker crash after %s through the sweeper even after disabling cleanup",
    async (step) => {
      if (step === "resume") await emulator.connect(oldRef, true);
      if (step === "stop") {
        const woken = await emulator.connect(oldRef, true);
        await woken.stop();
      }
      await update({
        maintenanceId: `${IDLE_CLAIM}${randomUUID()}`,
        updatedAt: new Date(Date.now() - 10 * 60_000),
      });
      await configure();

      await sweep();
      expect(await queued(recoveryKey())).toBeDefined();
      await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);

      expect(await row()).toMatchObject({ providerRef: oldRef, maintenanceId: null });
      expect(guest().state).toBe(step === "reserve" ? "suspended" : "stopped");
    },
  );

  it("finishes detaching after a worker crash once pendingDiskRef was stored", async () => {
    guest().state = "stopped";
    const saveName = randomUUID();
    const id = await (await disks()).save(oldRef, saveName);
    await update({
      maintenanceId: `${IDLE_CLAIM}${saveName}`,
      pendingDiskRef: id,
      pendingDiskRevision: String(guest().revision),
    });

    await cleanup();

    expect(emulator.requests.filter((r) => r.startsWith("save ")).length).toBe(1);
    await assertRestored(file);
  });

  it("fences an abandoned booting restore and deletes its unrecorded machine without losing the saved disk", async () => {
    await cleanup();
    const savedId = snapshot().id;
    const { homeKey } = await row();
    const entered = deferred<void>();
    const holdBoot = deferred<void>();
    vi.spyOn(sandbox, "prepare").mockImplementationOnce(async () => {
      entered.resolve();
      await holdBoot.promise;
    });
    const crashedBoot = start().catch((error: unknown) => error);
    await entered.promise;
    const [abandonedId, abandoned] = [...emulator.computers][0]!;
    const restoreTag = abandoned.metadata.restoreTag!;
    await prisma.computerExecutionLease.deleteMany({ where: { computerId } });
    await update({ updatedAt: new Date(Date.now() - 31 * 60_000) });

    await retryDiskCleanup(deps(), { provider: "instabox", homeKey, restoreTag });

    expect(await row()).toMatchObject({
      state: "stopped",
      savedDiskRef: savedId,
      providerRef: null,
    });
    const orphanKey = machineCleanupJobKey("instabox", abandonedId);
    expect(await queued(orphanKey)).toBeDefined();
    await createBackgroundJobHandlers(
      deps() as unknown as Parameters<typeof createBackgroundJobHandlers>[0],
    )["computer.machine-cleanup"]({ provider: "instabox", machineId: abandonedId, homeKey });
    expect(emulator.computers.has(abandonedId)).toBe(false);
    await jobs.cancel(orphanKey);

    await assertRestored(file);
    holdBoot.resolve();
    await crashedBoot;
  });

  it("deletes the unreferenced replacement machine immediately when resize fails during restore", async () => {
    await cleanup();
    snapshot().spec = { vcpus: 8, memMiB: 16384 };
    emulator.resizeFails = true;

    await expect(start()).rejects.toThrow();

    expect(emulator.computers.size).toBe(0);
    expect((await row()).savedDiskRef).toBe(snapshot().id);
  });

  it("applies a restored home version over a saved disk on the next start", async () => {
    guest().files.set("/usr/local/bin/program", { content: late.content, mode: 0o755 });
    const { homeKey, homeStorageId, homeStorageRevision: originalRevision } = await row();
    await tenant(() => home.writeFile(homeKey, file.path, "overwritten", context()));
    await cleanup();

    await restoreHomeVersion(db.prisma, homeKey, homeStorageId!, originalRevision!);
    expect(await row()).toMatchObject({ restorePending: true, pendingHomeFiles: [] });

    const ref = await assertRestored(file);
    expect(
      emulator.computers.get(ref.providerRef)?.files.get("/usr/local/bin/program")?.content,
    ).toEqual(late.content);
  });

  it.each(["reset", "recover"] as const)(
    "%s replaces a missing saved disk from the stored home and queues snapshot cleanup",
    async (mode) => {
      await cleanup();
      const id = snapshot().id;
      emulator.snapshots.clear();
      await expect(start()).rejects.toThrow();

      const fresh = await tenant(() => replaceComputer(deps(), computerId, mode, context()));

      expect((await row()).savedDiskRef).toBeNull();
      expect(await sandbox.readFile(fresh, file.path, context())).toEqual(
        new Uint8Array(file.content),
      );
      await deleteSaved(id);
    },
  );

  it("recovers snapshot deletion after its job exhausts retries past retention", async () => {
    await cleanup();
    const id = snapshot().id;
    await update({ savedDiskRef: null });
    const key = `computer.disk-cleanup:instabox:${id}`;
    vi.spyOn(emulator, "deleteSnapshot").mockRejectedValueOnce(new Error("provider unavailable"));
    await expect(
      retryDiskCleanup(deps(), { provider: "instabox", snapshotId: id }),
    ).rejects.toThrow("provider unavailable");
    await db.pool.query(
      `UPDATE graphile_worker._private_jobs
       SET attempts = max_attempts, run_at = now() - interval '8 days',
           updated_at = now() - interval '8 days'
       WHERE key = $1`,
      [key],
    );

    await createDeadJobPruner(db.pool, { intervalMs: 0 })();

    const recovered = await db.pool.query<{ attempts: number }>(
      "SELECT attempts FROM graphile_worker._private_jobs WHERE key = $1",
      [key],
    );
    expect(recovered.rows[0]?.attempts).toBe(0);
    await deleteSaved(id);
  });
});
