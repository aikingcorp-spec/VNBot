// SPDX-License-Identifier: LicenseRef-VNBot-Enterprise

import { randomUUID } from "node:crypto";
import type {
  AgentHomeStore,
  BackgroundJobAttempt,
  DiskSnapshots,
  JobPublisher,
  SandboxProvider,
  UnreferencedMachine,
} from "@rakazo/adapter-kit";
import {
  idleTrialComputerJob,
  machineCleanupJob,
  machineCleanupJobKey,
  RetryJobLaterError,
} from "@rakazo/adapter-kit";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import { DAY_MS, stoppedComputer } from "@rakazo/core";
import type { Computer, HeldLease, Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import {
  assertLeaseHeld,
  computerReplacementRuns,
  LeaseHeldError,
  rowLockClause,
  runAsSystem,
  runsOnComputer,
  withLease,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { diskBackup, IDLE_CLAIM } from "../computer-snapshots.js";
import { retryMachineCleanup } from "../machine-cleanup.js";
import {
  sandboxKindCapabilities,
  sandboxKindsWhere,
} from "../sandbox/sandbox-kind-capabilities.js";

const SWEEP_MS = 60 * 60_000;
const CLEANUP_BACKUP_MS = 60_000;
const ABANDONED_CLAIM_MS = 5 * 60_000;
const RETRY_MS = 15 * 60_000;
const MAX_RETRY_MS = 24 * 60 * 60_000;

type ScheduleDeps = { prisma: PrismaClient; jobs: JobPublisher };
type CleanupDeps = ScheduleDeps & {
  home: AgentHomeStore;
  sandbox: SandboxProvider;
  events: ThreadEvents;
};

export async function recordTrialComputerInteraction(
  prisma: PrismaClient,
  computer: { homeKey: string; kind: string; providerRef: string | null },
): Promise<void> {
  if (!computer.providerRef || !sandboxKindCapabilities(computer.kind).tracksHomeBackup) return;
  // Keep the lifecycle stamp separate from the use reported by the holder.
  await prisma.$executeRaw`
    UPDATE computers
    SET "lastInteractionAt" = GREATEST("lastInteractionAt", ${new Date()})
    WHERE "homeKey" = ${computer.homeKey}
      AND kind = ${computer.kind}
      AND "providerRef" = ${computer.providerRef}
      AND state = 'running'`;
}

function idleDuration(jobs: JobPublisher) {
  const hosted = process.env.VNBOT_HOSTED_PREPAID?.trim();
  if (!jobs.durableTransactions || hosted !== "1" || process.env.RAKAZO_DESKTOP_STACK_TOKEN)
    return undefined;
  const days = prepaidConfig()?.trial.idleMachineDays;
  return days === undefined ? undefined : days * DAY_MS;
}

/** What must hold both to reserve a computer and, under that claim, to delete its machine. */
function eligible(): Prisma.ComputerWhereInput {
  return {
    state: { in: ["stopped", "suspended"] },
    kind: {
      in: sandboxKindsWhere((kind) => kind.diskSnapshots === true && !kind.runsOnUserMachine),
    },
    providerRef: { not: null },
    ownConnection: false,
    savedDiskRef: null,
    pausePending: false,
    lastInteractionAt: { not: null },
    homeDiskId: null,
    homeDiskMountTokenId: null,
    restorePending: false,
    runningSince: null,
    space: {
      deletingAt: null,
      organization: {
        billing: { prepaid: true, paidAt: null, status: "trialing", trialEndsAt: { not: null } },
        billingOrders: {
          none: {
            OR: [{ paidAt: { not: null } }, { status: "paid" }, { receivedMinor: { gt: 0 } }],
          },
        },
      },
    },
  };
}

function dueAndUnused(now: Date, idleMs: number): Prisma.ComputerWhereInput {
  return {
    lastInteractionAt: { lte: new Date(+now - idleMs) },
    controlHolder: "none",
    controlLeaseId: null,
    OR: [{ controlLeaseExpiresAt: null }, { controlLeaseExpiresAt: { lte: now } }],
    executionLeases: { none: { expiresAt: { gt: now } } },
    updates: { none: { status: { in: ["queued", "running"] } } },
  };
}

const ownClaim = {
  maintenanceId: { startsWith: IDLE_CLAIM },
} satisfies Prisma.ComputerWhereInput;

function abandonedClaim(): Prisma.ComputerWhereInput {
  return { ...ownClaim, updatedAt: { lte: new Date(Date.now() - ABANDONED_CLAIM_MS) } };
}

const recoveryKey = (id: string) => `computer.idle-trial-recovery:${id}`;
const recoveryJob = (id: string, at: Date) => ({
  ...idleTrialComputerJob(id, at),
  replaceKey: recoveryKey(id),
});

/** Payment serializes on the billing row, and boots and leases on the computer row. */
async function lockWithBilling(tx: Prisma.TransactionClient, id: string) {
  const locked = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT c.id FROM computers c
    JOIN spaces s ON s.id = c."spaceId"
    JOIN billing_accounts a ON a."organizationId" = s."organizationId"
    WHERE c.id = ${id}
    ${rowLockClause("update", { of: ["c", "a"], wait: "skipLocked" })}`;
  return locked.length > 0;
}

async function hasActiveWork(
  db: Pick<Prisma.TransactionClient, "run" | "computerRun">,
  computer: Pick<Computer, "id" | "scope" | "userId" | "memberBotId">,
) {
  return Boolean(
    (await db.run.findFirst({
      where: { ...computerReplacementRuns(), AND: [runsOnComputer(computer)] },
      select: { id: true },
    })) ||
      (await db.computerRun.findFirst({
        where: { computerId: computer.id, endedAt: null },
        select: { id: true },
      })),
  );
}

export async function scheduleIdleTrialComputer(deps: ScheduleDeps, id: string): Promise<void> {
  const idleMs = idleDuration(deps.jobs);
  if (!idleMs) return;
  await runAsSystem("schedule cleanup of an idle trial computer", async () => {
    const computer = await deps.prisma.computer.findFirst({
      where: { id, ...eligible(), maintenanceId: null },
      select: { lastInteractionAt: true },
    });
    if (computer?.lastInteractionAt) {
      await deps.jobs.enqueue(
        idleTrialComputerJob(id, new Date(+computer.lastInteractionAt + idleMs)),
      );
    }
  });
}

/** Restores missed schedules, and frees computers a stopped worker left claimed. */
export function createIdleTrialComputerSweeper(deps: ScheduleDeps): () => Promise<void> {
  let nextSweep = 0;
  return async () => {
    const now = Date.now();
    if (now < nextSweep) return;
    nextSweep = now + SWEEP_MS;
    const replaceLockedBefore = new Date(now - ABANDONED_CLAIM_MS);
    await runAsSystem("recover idle trial computer cleanups", async () => {
      // Even with the policy since turned off: a claim keeps its customer waiting.
      const stuck = await deps.prisma.computer.findMany({
        where: abandonedClaim(),
        take: 100,
        select: { id: true },
      });
      for (const { id } of stuck) {
        await deps.jobs.enqueue({
          ...recoveryJob(id, new Date(now)),
          keepExisting: true,
          replaceLockedBefore,
        });
      }
      const idleMs = idleDuration(deps.jobs);
      if (!idleMs) return;
      let after: string | undefined;
      for (;;) {
        const rows: Array<{ id: string; lastInteractionAt: Date | null }> =
          await deps.prisma.computer.findMany({
            where: { ...eligible(), maintenanceId: null, ...(after && { id: { gt: after } }) },
            orderBy: { id: "asc" },
            take: 100,
            select: { id: true, lastInteractionAt: true },
          });
        for (const row of rows) {
          if (!row.lastInteractionAt) continue;
          await deps.jobs.enqueue({
            ...idleTrialComputerJob(row.id, new Date(+row.lastInteractionAt + idleMs)),
            keepExisting: true,
            replaceLockedBefore,
          });
        }
        if (rows.length < 100) return;
        after = rows.at(-1)?.id;
      }
    });
  };
}

/** Takes the maintenance claim, so starts, runs and updates wait as they do for an update. */
async function reserve(deps: CleanupDeps, id: string, idleMs: number) {
  const known = await deps.prisma.computer.findFirst({
    where: { id, ...eligible(), maintenanceId: null },
    select: { lastInteractionAt: true },
  });
  if (!known?.lastInteractionAt) return undefined;
  const due = new Date(+known.lastInteractionAt + idleMs);
  if (due > new Date()) {
    await deps.jobs.enqueue(idleTrialComputerJob(id, due));
    return undefined;
  }
  const claim = `${IDLE_CLAIM}${randomUUID()}`;
  return deps.prisma.$transaction(async (tx) => {
    if (!(await lockWithBilling(tx, id))) return undefined;
    const now = new Date();
    const computer = await tx.computer.findFirst({
      where: { id, ...eligible(), maintenanceId: null, AND: [dueAndUnused(now, idleMs)] },
    });
    if (!computer || (await hasActiveWork(tx, computer))) return undefined;
    await tx.computer.update({ where: { id }, data: { maintenanceId: claim } });
    await deps.jobs.enqueueIn(tx, recoveryJob(id, new Date(+now + ABANDONED_CLAIM_MS)));
    return { ...computer, maintenanceId: claim };
  });
}

async function held(deps: CleanupDeps, c: Computer, lease: HeldLease) {
  lease.signal.throwIfAborted();
  const row = await deps.prisma.computer.findFirst({
    where: {
      id: c.id,
      kind: c.kind,
      providerRef: c.providerRef,
      maintenanceId: c.maintenanceId,
      ownConnection: false,
    },
    select: { id: true },
  });
  if (!row) throw new Error("Maintenance ended");
  lease.signal.throwIfAborted();
}

async function stopRunning(deps: CleanupDeps, c: Computer, disks: DiskSnapshots, lease: HeldLease) {
  const id = c.providerRef!;
  const current = await disks.inspect(id);
  if (current.state !== "running") return current;
  await held(deps, c, lease);
  await disks.stop(id, lease.signal);
  const stopped = await disks.inspect(id);
  if (stopped.state !== "stopped") throw new Error("Stop not confirmed");
  return stopped;
}

async function save(deps: CleanupDeps, c: Computer, disks: DiskSnapshots, lease: HeldLease) {
  const source = c.providerRef!;
  const before = await disks.inspect(source);
  if (before.state === "running") throw new Error("Unexpected running machine");
  if (before.state === "paused") {
    await held(deps, c, lease);
    await disks.resume(source, lease.signal);
  }
  const stopped = before.state === "paused" ? await stopRunning(deps, c, disks, lease) : before;
  if (stopped.state !== "stopped" || !stopped.revision) throw new Error("No stopped disk revision");
  const saveName = c.maintenanceId!.slice(IDLE_CLAIM.length);
  const backup = diskBackup({ provider: c.kind, source, saveName });
  await deps.jobs.enqueue(backup);
  await held(deps, c, lease);
  const pendingDiskRef = await disks.save(source, saveName, lease.signal);
  return deps.prisma.$transaction(async (tx) => {
    await assertLeaseHeld(tx, lease);
    const saved = await tx.computer.update({
      where: { id: c.id, maintenanceId: c.maintenanceId, providerRef: source },
      data: { pendingDiskRef, pendingDiskRevision: stopped.revision },
    });
    await deps.jobs.cancelIn(tx, backup.replaceKey);
    return saved;
  });
}

async function detach(deps: CleanupDeps, c: Computer, lease: HeldLease) {
  const machine: UnreferencedMachine = { provider: c.kind, machineId: c.providerRef! };
  return deps.prisma.$transaction(async (tx) => {
    await assertLeaseHeld(tx, lease);
    const idleMs = idleDuration(deps.jobs);
    if (!idleMs || !(await lockWithBilling(tx, c.id))) return false;
    const now = new Date();
    if (await hasActiveWork(tx, c)) return false;
    const detached = await tx.computer.updateMany({
      where: {
        id: c.id,
        ...eligible(),
        kind: c.kind,
        providerRef: c.providerRef,
        maintenanceId: c.maintenanceId,
        pendingDiskRef: c.pendingDiskRef,
        pendingDiskRevision: c.pendingDiskRevision,
        AND: [dueAndUnused(now, idleMs)],
      },
      data: {
        ...stoppedComputer({ machine: "gone", control: "release" }),
        screenUrl: null,
        screenGeneration: { increment: 1 },
        savedDiskRef: c.pendingDiskRef,
        pendingDiskRef: null,
        pendingDiskRevision: null,
        maintenanceId: null,
      },
    });
    if (!detached.count) return false;
    await deps.jobs.enqueueIn(tx, machineCleanupJob(machine, new Date(+now + CLEANUP_BACKUP_MS)));
    await deps.jobs.cancelIn(tx, recoveryKey(c.id));
    return machine;
  });
}

async function processSave(
  deps: CleanupDeps,
  id: string,
  lease: HeldLease,
  attempt?: BackgroundJobAttempt,
) {
  const prior = await deps.prisma.computer.findFirst({ where: { id, ...ownClaim } });
  const idleMs = idleDuration(deps.jobs);
  if (!prior && (!idleMs || !deps.sandbox.deleteMachine || !deps.sandbox.diskSnapshots)) return;
  const c = prior ?? (await reserve(deps, id, idleMs!));
  if (!c) return;
  const disks = await deps.sandbox.diskSnapshots?.(c.kind);
  if (!disks || !c.providerRef || c.ownConnection) {
    if (prior) throw new Error("Cannot recover the original computer connection");
    await deps.prisma.computer.updateMany({
      where: { id, maintenanceId: c.maintenanceId },
      data: { maintenanceId: null },
    });
    return;
  }

  let machine: UnreferencedMachine | false = false;
  try {
    // A worker that vanished before storing the snapshot may have left a resumed machine.
    // Recover that machine first, even when payment or policy now forbids another save.
    if (!idleMs || (prior && !prior.pendingDiskRef)) throw new Error("Interrupted disk save");
    const saved = prior ?? (await save(deps, c, disks, lease));
    const status = await disks.status(saved.pendingDiskRef!, c.providerRef);
    const current = await disks.inspect(c.providerRef);
    if (current.state !== "stopped" || current.revision !== saved.pendingDiskRevision)
      throw new Error("Source changed after stop");
    if (
      status === "pending" &&
      (await deps.prisma.computer.findFirst({
        where: {
          id,
          ...eligible(),
          maintenanceId: c.maintenanceId,
          AND: [dueAndUnused(new Date(), idleMs)],
        },
        select: { id: true },
      })) &&
      !(await hasActiveWork(deps.prisma, c)) &&
      Date.now() - saved.updatedAt.getTime() < 6 * 60 * 60_000
    ) {
      await held(deps, c, lease);
      await deps.jobs.enqueue(recoveryJob(id, new Date(Date.now() + 60_000)));
      return;
    }
    if (status !== "ready") throw new Error("Disk save unavailable");
    machine = await detach(deps, saved, lease);
    if (!machine) throw new Error("Computer no longer eligible");
  } catch (error) {
    getLogger().warn("computer.idle_trial_kept", { "computer.id": id, error });
    await held(deps, c, lease);
    await stopRunning(deps, c, disks, lease);
    await deps.prisma.$transaction(async (tx) => {
      await assertLeaseHeld(tx, lease);
      const freed = await tx.computer.updateMany({
        where: { id, maintenanceId: c.maintenanceId, providerRef: c.providerRef },
        data: { maintenanceId: null, pendingDiskRef: null, pendingDiskRevision: null },
      });
      if (freed.count) await deps.jobs.cancelIn(tx, recoveryKey(id));
    });
    await notify(deps, c.spaceId);
    const delay = Math.min(RETRY_MS * 2 ** ((attempt?.number ?? 1) - 1), MAX_RETRY_MS);
    throw new RetryJobLaterError(delay, { cause: error });
  }
  await notify(deps, c.spaceId);
  await retryMachineCleanup(deps, machine);
  await deps.jobs.cancel(machineCleanupJobKey(machine.provider, machine.machineId));
}

function notify(deps: CleanupDeps, spaceId: string) {
  return bestEffort(
    "notify waiting computer users",
    deps.events.publishSpaceChange?.(spaceId, "computerUpdates"),
  );
}

export async function cleanUpIdleTrialComputer(
  deps: CleanupDeps,
  id: string,
  attempt?: BackgroundJobAttempt,
) {
  await runAsSystem("save idle trial computer", async () => {
    if (
      !idleDuration(deps.jobs) &&
      !(await deps.prisma.computer.findFirst({ where: { id, ...ownClaim }, select: { id: true } }))
    )
      return;
    try {
      await withLease(
        deps.prisma,
        IDLE_CLAIM + id,
        { ttlMs: 120_000, signal: AbortSignal.timeout(4 * 60_000) },
        (lease) => processSave(deps, id, lease, attempt),
      );
    } catch (error) {
      if (!(error instanceof LeaseHeldError)) throw error;
    }
  });
}
