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
import { acquireComputerExecutionLease } from "./computer-execution-lease.js";
import { sleepComputerIfIdle } from "./computer-idle.js";
import { provisionComputer } from "./computer-lifecycle.js";
import { queueComputerUpdate } from "./computer-update.js";
import { checkpointComputerWorkspace } from "./computer-workspace.js";
import { createIdleTrialComputerSweeper } from "./idle-trial-computer.js";
import { machineCleanupRecords } from "./machine-cleanup.js";
import { toComputerRef } from "./screens/computer-support.js";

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
  const recoveryKey = () => `computer.idle-trial-recovery:${computerId}`;
  const guest = () => emulator.computers.get(oldRef)!;
  const commandsTagged = (tag: string) =>
    emulator.commands.filter((command) => command.includes(`# vnbot-workspace-seal:${tag}`)).length;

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
    expect(commandsTagged("seal")).toBe(0);
    expect(await queued(cleanupKey)).toBeUndefined();
  }

  /** A cleanup that claimed the computer and then gave it up. */
  async function assertGivenUp() {
    expect(await row()).toMatchObject({ providerRef: oldRef, maintenanceId: null });
    expect(guest()).toMatchObject({ state: "stopped", sealed: false });
    expect(await queued(cleanupKey)).toBeUndefined();
    expect(await queued(recoveryKey())).toBeUndefined();
    const resumed = await start();
    expect(resumed.providerRef).toBe(oldRef);
    await sandbox.writeFile(resumed, late, context());
    expect(await sandbox.readFile(resumed, file.path, context())).toEqual(file.content);
  }

  async function assertRestored(...files: Array<typeof file>) {
    expect((await row()).providerRef).toBeNull();
    expect(emulator.computers.has(oldRef)).toBe(false);
    home = objectHome(path.join(dataDir, "other-host"));
    const replacement = await start();
    expect(replacement.providerRef).not.toBe(oldRef);
    for (const saved of files) {
      expect(await sandbox.readFile(replacement, saved.path, context())).toEqual(saved.content);
    }
  }

  it.each(["running", "ended"])("deletes the machine of a due %s trial", async (trial) => {
    if (trial === "ended") {
      const expires = new Date(Date.now() - DAY);
      await account({ trialEndsAt: expires, currentPeriodEndsAt: expires });
    }
    const usage = () =>
      Promise.all([
        prisma.computerRun.findMany({ where: { computerId }, orderBy: { id: "asc" } }),
        prisma.computerUpdate.count({ where: { computerId } }),
      ]);
    const before = await usage();

    await cleanup();

    expect(await row()).toMatchObject({
      state: "stopped",
      providerRef: null,
      maintenanceId: null,
      runningSince: null,
      homeBackupPendingAt: null,
      lastInteractionAt: dueFrom,
    });
    // The housekeeping start spends no allowance and shows as no activity.
    expect(await usage()).toEqual(before);
    expect(events.append).not.toHaveBeenCalled();
    expect(await queued(cleanupKey)).toBeUndefined();
    expect(await queued(recoveryKey())).toBeUndefined();
    if (trial === "ended") {
      const extended = new Date(Date.now() + DAY);
      await account({ trialEndsAt: extended, currentPeriodEndsAt: extended });
    }
    await assertRestored(file);
  });

  it("saves files a guest wrote after the automatic stop checkpoint", async () => {
    await start();
    await update({ updatedAt: dueFrom, controlHolder: "none" });
    Object.assign(sandbox, { inspectBackgroundWork: async () => "idle" });
    const stop = sandbox.stop.bind(sandbox);
    vi.spyOn(sandbox, "stop").mockImplementationOnce(async (ref, ctx) => {
      await sandbox.writeFile(ref, late, ctx);
      return stop(ref, ctx);
    });
    await tenant(() => sleepComputerIfIdle(deps(), computerId));
    // An ordinary saved stop is a complete backup.
    expect(await row()).toMatchObject({
      state: "suspended",
      providerRef: oldRef,
      homeBackupPendingAt: null,
    });
    const { homeKey } = await row();
    await expect(home.readFile(homeKey, late.path, context())).rejects.toMatchObject({
      code: "ENOENT",
    });
    await update({ lastInteractionAt: dueFrom });

    await cleanup();

    await assertRestored(file, late);
  });

  it("keeps guest-notes.txt, and no guest program writes after the save", async () => {
    // The paused machine holds a program that resumes with it and writes until it is sealed.
    emulator.onSeal = () => expect(emulator.guestWrite(oldRef, late.path, late.content)).toBe(true);
    const lost = () => emulator.guestWrite(oldRef, "lost.txt", late.content);
    const store = home as ObjectAgentHomeStore;
    const verify = store.hasSavedRevision.bind(store);
    vi.spyOn(store, "hasSavedRevision").mockImplementationOnce(async (key, revision) => {
      const saved = await verify(key, revision);
      expect(lost()).toBe(false);
      return saved;
    });
    const kill = emulator.kill.bind(emulator);
    vi.spyOn(emulator, "kill").mockImplementationOnce(async (id) => {
      const detached = await row();
      expect(detached).toMatchObject({ providerRef: null, maintenanceId: null });
      expect(await verify(detached.homeKey, detached.homeRevision)).toBe(true);
      expect(lost()).toBe(false);
      return kill(id);
    });

    await cleanup();

    expect(emulator.kill).toHaveBeenCalledOnce();
    await assertRestored(file, late);
  });

  it.each(["slipped past the seal", "came after the seal was lifted"])(
    "saves again when a write between export and check %s",
    async (how) => {
      let inspections = 0;
      emulator.onInspect = (computer) => {
        inspections += 1;
        if (inspections > 1) return;
        if (how === "came after the seal was lifted") computer.sealed = false;
        computer.files.set(`/home/user/rakazo-home/${late.path}`, {
          content: late.content,
          mode: 0o644,
        });
      };

      await cleanup();

      expect(commandsTagged("seal")).toBe(2);
      expect(commandsTagged("inspect")).toBe(2);
      await assertRestored(file, late);
    },
  );

  it("gives up on a workspace that changes during every save", async () => {
    let writes = 0;
    emulator.onInspect = (computer) => {
      writes += 1;
      computer.files.set(`/home/user/rakazo-home/write-${writes}`, {
        content: late.content,
        mode: 0o644,
      });
    };

    await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);

    expect(commandsTagged("seal")).toBe(3);
    await assertGivenUp();
  });

  it("holds every app writer off while the computer is reserved", async () => {
    const exporting = deferred<void>();
    const release = deferred<void>();
    const exportWorkspace = sandbox.exportWorkspace.bind(sandbox);
    vi.spyOn(sandbox, "exportWorkspace").mockImplementationOnce(async function* (ref, ctx, limits) {
      exporting.resolve();
      await release.promise;
      yield* exportWorkspace(ref, ctx, limits);
    });
    const running = cleanup();
    await exporting.promise;
    const { maintenanceId } = await row();
    expect(maintenanceId).toMatch(/^idle-trial:/);
    expect((await queued(recoveryKey()))!.run_at.getTime()).toBeGreaterThan(Date.now() + 60_000);
    const busy = { name: "ComputerBusyError" };

    await expect(start()).rejects.toMatchObject(busy);
    await expect(
      tenant(() =>
        acquireComputerExecutionLease(db.prisma, {
          computerId,
          runId: "run-during-cleanup",
          botId: identity.botId,
        }),
      ),
    ).rejects.toMatchObject(busy);
    await expect(
      tenant(() => queueComputerUpdate(deps(), computerId, identity.botId)),
    ).rejects.toMatchObject(busy);
    // Even a connection opened before the claim cannot write into the sealed workspace.
    await expect(sandbox.writeFile(toComputerRef(await row()), late, context())).rejects.toThrow(
      "read-only",
    );
    release.resolve();
    await running;

    await assertRestored(file);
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

  it("does not count a run that arrived after the claim and is waiting", async () => {
    const sealWorkspace = sandbox.sealWorkspace!.bind(sandbox);
    vi.spyOn(sandbox, "sealWorkspace").mockImplementationOnce(async (ref, ctx) => {
      await createRun("queued");
      return sealWorkspace(ref, ctx);
    });

    await cleanup();

    await assertRestored(file);
  });

  it.each([
    ["a payment", () => account({ paidAt: new Date() })],
    [
      "a new holder of the computer",
      async () => {
        await prisma.computerExecutionLease.create({
          data: {
            computerId,
            botId: identity.botId,
            runId: "late-run",
            fence: 1,
            expiresAt: new Date(Date.now() + 60_000),
          },
        });
      },
    ],
    ["another use of the computer", () => update({ lastInteractionAt: new Date() })],
  ])("keeps the original machine after %s during the save", async (_name, race) => {
    const store = home as ObjectAgentHomeStore;
    const verify = store.hasSavedRevision.bind(store);
    vi.spyOn(store, "hasSavedRevision").mockImplementationOnce(async (key, revision) => {
      await race();
      return verify(key, revision);
    });

    await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);

    await prisma.computerExecutionLease.deleteMany({ where: { computerId } });
    await assertGivenUp();
  });

  it("keeps the machine while a payment holds the billing account", async () => {
    const client = await db.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query('SELECT 1 FROM billing_accounts WHERE "organizationId" = $1 FOR UPDATE', [
        identity.spaceId,
      ]);
      await assertUntouched();
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });

  it("keeps the machine when a home write lands after the save", async () => {
    const store = home as ObjectAgentHomeStore;
    const verify = store.hasSavedRevision.bind(store);
    vi.spyOn(store, "hasSavedRevision").mockImplementationOnce(async (key, revision) => {
      await store.writeFile(key, "imported.txt", "imported", context());
      return verify(key, revision);
    });

    await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);

    await assertGivenUp();
  });

  it.each([
    [
      "the guest cannot seal the workspace",
      () => {
        emulator.fails = (command) => command.includes("vnbot-workspace-seal:seal");
      },
    ],
    [
      "the guest cannot be inspected",
      () => {
        emulator.fails = (command) => command.includes("vnbot-workspace-seal:inspect");
      },
    ],
    [
      "the export fails",
      () => {
        vi.spyOn(sandbox, "exportWorkspace").mockImplementationOnce(() => {
          throw new Error("export failed");
        });
      },
    ],
    [
      "the store refuses the save",
      () => {
        vi.spyOn(storage, "put").mockRejectedValue(new Error("storage unavailable"));
      },
    ],
    [
      "the saved revision does not verify",
      () => {
        vi.spyOn(home as ObjectAgentHomeStore, "hasSavedRevision").mockResolvedValueOnce(false);
      },
    ],
    [
      "the provider cannot pause",
      () => {
        vi.spyOn(sandbox, "stop").mockRejectedValueOnce(new Error("provider unavailable"));
      },
    ],
  ])("gives the machine up and retries later when %s", async (_name, fail) => {
    fail();

    const failure = await cleanup(3).then(
      () => undefined,
      (error: unknown) => error,
    );

    // The third try of a job waits longer than the first.
    expect(failure).toBeInstanceOf(RetryJobLaterError);
    expect((failure as RetryJobLaterError).delayMs).toBe(60 * 60_000);
    vi.restoreAllMocks();
    emulator.fails = () => false;
    await assertGivenUp();
  });

  it("gives up a save that runs past its time limit", async () => {
    const limit = new AbortController();
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) =>
      ms === 20 * 60_000 ? limit.signal : timeout(ms),
    );
    const reached = deferred<AbortSignal>();
    vi.spyOn(sandbox, "sealWorkspace").mockImplementationOnce((_ref, ctx) => {
      reached.resolve(ctx.signal);
      return new Promise<string>(() => {});
    });
    const running = cleanup().catch((error: unknown) => error);
    const signal = await reached.promise;

    limit.abort(new Error("out of time"));

    expect(await running).toBeInstanceOf(RetryJobLaterError);
    // Provider calls under way are told to stop too.
    expect(signal.aborted).toBe(true);
    await assertGivenUp();
  });

  it("lifts the seal on the next start when the machine could not be stopped", async () => {
    emulator.fails = (command) => command.includes("vnbot-workspace-seal:inspect");
    vi.spyOn(sandbox, "unsealWorkspace").mockRejectedValueOnce(new Error("provider unavailable"));

    await expect(cleanup()).rejects.toBeInstanceOf(RetryJobLaterError);

    expect(await row()).toMatchObject({ providerRef: oldRef, maintenanceId: null });
    emulator.fails = () => false;
    await sandbox.stop(toComputerRef(await row()), context());
    const resumed = await start();
    // The next start lifts a seal that outlived the cleanup.
    expect(guest().sealed).toBe(false);
    await sandbox.writeFile(resumed, late, context());
  });

  it.each(["sealWorkspace", "exportWorkspace", "inspectSealedWorkspace", "stop"] as const)(
    "recovers a worker that stopped at %s, and fences it if it wakes",
    async (step) => {
      const reached = deferred<void>();
      const wake = deferred<void>();
      const original = (sandbox[step] as (...args: never[]) => unknown).bind(sandbox);
      vi.spyOn(sandbox, step).mockImplementationOnce(((...args: never[]) => {
        reached.resolve();
        if (step === "exportWorkspace") {
          return (async function* () {
            await wake.promise;
            yield* original(...args) as AsyncIterable<never>;
          })();
        }
        return wake.promise.then(() => original(...args));
      }) as never);
      const stopped = cleanup().catch((error: unknown) => error);
      await reached.promise;
      // While the claim is fresh, another delivery leaves it alone and keeps the recovery due.
      const touched = new Date();
      await update({ updatedAt: touched });
      await cleanup();
      expect((await row()).maintenanceId).toMatch(/^idle-trial:/);
      expect((await queued(recoveryKey()))!.run_at).toEqual(
        new Date(touched.getTime() + 30 * 60_000),
      );

      await update({ updatedAt: new Date(Date.now() - 31 * 60_000) });
      await cleanup();

      expect(await row()).toMatchObject({ providerRef: oldRef, maintenanceId: null });
      expect(guest()).toMatchObject({ state: "stopped", sealed: false });
      wake.resolve();
      expect(await stopped).toBeInstanceOf(RetryJobLaterError);
      expect((await row()).providerRef).toBe(oldRef);
      expect(emulator.computers.has(oldRef)).toBe(true);
      await cleanup();
      await assertRestored(file);
    },
  );

  it("frees an abandoned claim from the sweep even with the policy turned off", async () => {
    await update({
      maintenanceId: `idle-trial:${randomUUID()}`,
      updatedAt: new Date(Date.now() - 31 * 60_000),
    });
    await configure();

    await sweep();
    expect(await queued(recoveryKey())).toBeDefined();
    expect(await queued(jobKey())).toBeUndefined();
    await cleanup();

    expect(await row()).toMatchObject({ providerRef: oldRef, maintenanceId: null });
    expect(guest().state).toBe("stopped");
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

    expect(commandsTagged("seal")).toBe(1);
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
  const keepHomesLocally = () => {
    home = new LocalAgentHomeStore(dataDir);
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
    ["is self-hosted", () => vi.stubEnv("VNBOT_HOSTED_ACCOUNT_SERVICES", "")],
    ["is a desktop install", () => vi.stubEnv("RAKAZO_DESKTOP_STACK_TOKEN", "test")],
    ["uses its own provider account", () => update({ ownConnection: true })],
    ["has a provider that cannot seal", () => update({ kind: "boat" })],
    ["keeps homes in a local store", keepHomesLocally],
    ["has no configured days", () => configure()],
    ["is running", () => update({ state: "running" })],
    ["is booting", () => update({ state: "booting" })],
    ["is still accruing time", () => update({ runningSince: new Date() })],
    ["has a pending backup", () => update({ homeBackupPendingAt: new Date() })],
    ["skipped its backup", () => update({ backupSkippedReason: "bytes" })],
    ["has no saved home", () => update({ homeRevision: "empty" })],
    ["has no saved home time", () => update({ homeRevisionAt: null })],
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
});
