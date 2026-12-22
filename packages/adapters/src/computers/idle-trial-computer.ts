import { randomUUID } from "node:crypto";
import type {
  AdapterContext,
  AgentHomeStore,
  BackgroundJobAttempt,
  JobPublisher,
  SandboxProvider,
  UnreferencedMachine,
} from "@rakazo/adapter-kit";
import {
  createAdapterContext,
  idleTrialComputerJob,
  machineCleanupJob,
  machineCleanupJobKey,
  RetryJobLaterError,
} from "@rakazo/adapter-kit";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import { pollUntil, retry, stoppedComputer, withAbort } from "@rakazo/core";
import type { Computer, Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import { computerReplacementRuns, runAsSystem, runsOnComputer } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { ObjectAgentHomeStore } from "../storage/home-object-store.js";
import { ComputerBusyError } from "./computer-execution-lease.js";
import { checkpointComputerWorkspace } from "./computer-workspace.js";
import { retryMachineCleanup } from "./machine-cleanup.js";
import { sandboxKindCapabilities, sandboxKindsWhere } from "./sandbox/sandbox-kind-capabilities.js";
import { toComputerRef } from "./screens/computer-support.js";

const DAY_MS = 86_400_000;
const SWEEP_MS = 60 * 60_000;
const CLEANUP_BACKUP_MS = 60_000;
/** The longest one cleanup may hold a computer, and when its claim then counts as abandoned. */
const CLEANUP_LIMIT_MS = 20 * 60_000;
const ABANDONED_CLAIM_MS = 30 * 60_000;
const UNSEAL_LIMIT_MS = 2 * 60_000;
/** A workspace that changes during this many saves is left for a later day. */
const SAVE_TRIES = 3;
const RETRY_MS = 15 * 60_000;
const MAX_RETRY_MS = 24 * 60 * 60_000;
/** Marks the maintenance claim, the one computer updates take, as this cleanup's. */
const CLAIM_PREFIX = "idle-trial:";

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

/**
 * For a write into a stored home. A cleanup saving that home from the guest would drop it, so the
 * write waits for the cleanup to let the computer go.
 */
export async function waitForIdleTrialCleanup(
  prisma: PrismaClient,
  computer: { id: string; maintenanceId: string | null },
): Promise<void> {
  if (!computer.maintenanceId?.startsWith(CLAIM_PREFIX)) return;
  await pollUntil(
    async () => {
      const current = await prisma.computer.findUnique({
        where: { id: computer.id },
        select: { maintenanceId: true },
      });
      return current?.maintenanceId?.startsWith(CLAIM_PREFIX) ? undefined : true;
    },
    {
      intervalMs: 500,
      timeoutMs: CLEANUP_LIMIT_MS,
      onTimeout: () => {
        throw new ComputerBusyError();
      },
    },
  );
}

function idleDuration(jobs: JobPublisher) {
  const hosted = process.env.VNBOT_HOSTED_ACCOUNT_SERVICES?.trim();
  if (
    !jobs.durableTransactions ||
    !hosted ||
    !/^1+$/.test(hosted) ||
    process.env.RAKAZO_DESKTOP_STACK_TOKEN
  )
    return undefined;
  const days = prepaidConfig()?.trial.idleMachineDays;
  return days === undefined ? undefined : days * DAY_MS;
}

/** What must hold both to reserve a computer and, under that claim, to delete its machine. */
function eligible(): Prisma.ComputerWhereInput {
  return {
    state: { in: ["stopped", "suspended"] },
    kind: {
      in: sandboxKindsWhere(
        (kind) =>
          kind.tracksHomeBackup === true && kind.sealsWorkspace === true && !kind.runsOnUserMachine,
      ),
    },
    providerRef: { not: null },
    ownConnection: false,
    homeBackupPendingAt: null,
    backupSkippedReason: null,
    homeRevision: { notIn: ["", "empty"] },
    homeRevisionAt: { not: null },
    lastInteractionAt: { not: null },
    homeDiskId: null,
    homeDiskMountTokenId: null,
    restorePending: false,
    runningSince: null,
    space: {
      deletingAt: null,
      organization: {
        billing: { prepaid: true, paidAt: null, status: "trialing", trialEndsAt: { not: null } },
        billingOrders: { none: { OR: [{ paidAt: { not: null } }, { status: "paid" }] } },
      },
    },
  };
}

function dueAndUnused(now: Date, idleMs: number): Prisma.ComputerWhereInput {
  return {
    lastInteractionAt: { lte: new Date(+now - idleMs) },
    controlHolder: "none",
    OR: [{ controlLeaseExpiresAt: null }, { controlLeaseExpiresAt: { lte: now } }],
    executionLeases: { none: { expiresAt: { gt: now } } },
    updates: { none: { status: { in: ["queued", "running"] } } },
  };
}

const ownClaim = {
  maintenanceId: { startsWith: CLAIM_PREFIX },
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
    FOR UPDATE OF c, a SKIP LOCKED`;
  return locked.length > 0;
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
  const claim = `${CLAIM_PREFIX}${randomUUID()}`;
  return deps.prisma.$transaction(async (tx) => {
    if (!(await lockWithBilling(tx, id))) return undefined;
    const now = new Date();
    const computer = await tx.computer.findFirst({
      where: { id, ...eligible(), maintenanceId: null, AND: [dueAndUnused(now, idleMs)] },
    });
    if (!computer) return undefined;
    const activeRun = await tx.run.findFirst({
      where: { ...computerReplacementRuns(), AND: [runsOnComputer(computer)] },
      select: { id: true },
    });
    const openStretch = await tx.computerRun.findFirst({
      where: { computerId: id, endedAt: null },
      select: { id: true },
    });
    if (activeRun || openStretch) return undefined;
    await tx.computer.update({ where: { id }, data: { maintenanceId: claim } });
    await deps.jobs.enqueueIn(tx, recoveryJob(id, new Date(+now + ABANDONED_CLAIM_MS)));
    return { computer, claim };
  });
}

/**
 * Saves the sealed workspace and drops the machine reference, or returns undefined when the
 * machine must be kept. A run that arrived after the claim is waiting, so it does not count.
 */
async function saveAndDetach(
  deps: CleanupDeps & { home: ObjectAgentHomeStore },
  computer: Computer,
  claim: string,
  idleMs: number,
  context: AdapterContext,
): Promise<UnreferencedMachine | undefined> {
  const { sandbox, home } = deps;
  const ref = toComputerRef(computer);
  const changed = new Error("The workspace changed during the save");
  const save = async () => {
    context.signal.throwIfAborted();
    // Not a boot: no allowance, activity or use is recorded for this.
    const sealed = await sandbox.sealWorkspace!(ref, context);
    const revision = await checkpointComputerWorkspace(
      home,
      sandbox,
      computer.homeKey,
      ref,
      context,
      { prisma: deps.prisma, computer },
    );
    if (!revision) return undefined;
    context.signal.throwIfAborted();
    // The store holds this revision now, whatever happens next.
    const recorded = await deps.prisma.computer.updateMany({
      where: { id: computer.id, maintenanceId: claim },
      data: { homeRevision: revision, homeRevisionAt: new Date() },
    });
    if (!recorded.count) return undefined;
    if ((await sandbox.inspectSealedWorkspace!(ref, context)) !== sealed) throw changed;
    context.signal.throwIfAborted();
    // Paused at once, with the seal in memory: no guest program runs again.
    await sandbox.stop(ref, context);
    if (!(await home.hasSavedRevision(computer.homeKey, revision))) return undefined;
    context.signal.throwIfAborted();
    return detach(deps, computer, claim, idleMs);
  };
  return retry(save, {
    attempts: SAVE_TRIES,
    delayMs: 0,
    signal: context.signal,
    retryable: (error) => error === changed,
  });
}

async function detach(
  deps: CleanupDeps,
  computer: Computer,
  claim: string,
  idleMs: number,
): Promise<UnreferencedMachine | undefined> {
  const machine = {
    provider: computer.kind,
    machineId: computer.providerRef!,
    homeKey: computer.homeKey,
  };
  return deps.prisma.$transaction(async (tx) => {
    if (!(await lockWithBilling(tx, computer.id))) return undefined;
    const now = new Date();
    const unchanged = await tx.computer.findFirst({
      where: {
        id: computer.id,
        ...eligible(),
        maintenanceId: claim,
        // The deletion record must name the reference being dropped.
        providerRef: computer.providerRef,
        AND: [dueAndUnused(now, idleMs)],
      },
      select: { id: true },
    });
    if (!unchanged) return undefined;
    await tx.computer.update({
      where: { id: computer.id },
      data: {
        ...stoppedComputer({ machine: "gone", control: "release" }),
        screenUrl: null,
        screenGeneration: { increment: 1 },
        maintenanceId: null,
      },
    });
    // The deletion record and dropping the provider reference commit together.
    await deps.jobs.enqueueIn(tx, machineCleanupJob(machine, new Date(+now + CLEANUP_BACKUP_MS)));
    await deps.jobs.cancelIn(tx, recoveryKey(computer.id));
    return machine;
  });
}

function notify(deps: CleanupDeps, spaceId: string) {
  return bestEffort(
    "notify the Space of a trial computer cleanup",
    deps.events.publishSpaceChange?.(spaceId, "computerUpdates"),
  );
}

/** Leaves the original machine stopped and attached, then frees the computer. */
async function giveUp(deps: CleanupDeps, computer: Computer, claim: string) {
  const held = await deps.prisma.computer.findFirst({
    where: { id: computer.id, maintenanceId: claim },
    select: { id: true },
  });
  if (!held) return;
  const context = {
    ...createAdapterContext(computer, computer.homeKey, claim),
    signal: AbortSignal.timeout(UNSEAL_LIMIT_MS),
  };
  await bestEffort(
    "stop a trial computer whose cleanup was given up",
    deps.sandbox.unsealWorkspace &&
      withAbort(deps.sandbox.unsealWorkspace(toComputerRef(computer), context), context.signal),
  );
  await deps.prisma.$transaction(async (tx) => {
    const freed = await tx.computer.updateMany({
      where: { id: computer.id, maintenanceId: claim },
      data: { maintenanceId: null },
    });
    if (freed.count) await deps.jobs.cancelIn(tx, recoveryKey(computer.id));
  });
  await notify(deps, computer.spaceId);
}

/** True when another cleanup holds or held the computer, so this delivery is done. */
async function recoverAbandonedCleanup(deps: CleanupDeps, id: string): Promise<boolean> {
  const stale = await deps.prisma.computer.findFirst({ where: { id, ...ownClaim } });
  if (!stale) return false;
  const abandonedAt = +stale.updatedAt + ABANDONED_CLAIM_MS;
  if (abandonedAt > Date.now()) {
    // Its own writes move the row's stamp, so the recovery moves with it.
    await deps.jobs.enqueue(recoveryJob(id, new Date(abandonedAt)));
    return true;
  }
  // Taking the claim over first makes a late worker lose every later write.
  const claim = `${CLAIM_PREFIX}${randomUUID()}`;
  const taken = await deps.prisma.computer.updateMany({
    where: { id, maintenanceId: stale.maintenanceId, updatedAt: stale.updatedAt },
    data: { maintenanceId: claim },
  });
  if (taken.count) await giveUp(deps, stale, claim);
  return true;
}

/**
 * Deletes the machine of a trial computer nobody used for the configured days, once its home is
 * saved from a sealed workspace. Any doubt keeps the machine.
 */
export async function cleanUpIdleTrialComputer(
  deps: CleanupDeps,
  id: string,
  attempt?: BackgroundJobAttempt,
): Promise<void> {
  await runAsSystem("delete an idle trial computer", async () => {
    if (await recoverAbandonedCleanup(deps, id)) return;
    const idleMs = idleDuration(deps.jobs);
    const { home, sandbox } = deps;
    // A local home store lives on one server, so it is not where a deleted machine's files go.
    if (!idleMs || !(home instanceof ObjectAgentHomeStore)) return;
    if (!sandbox.sealWorkspace || !sandbox.inspectSealedWorkspace || !sandbox.deleteMachine) return;
    const reserved = await reserve(deps, id, idleMs);
    if (!reserved) return;
    const { computer, claim } = reserved;
    const signal = AbortSignal.timeout(CLEANUP_LIMIT_MS);
    const context = { ...createAdapterContext(computer, computer.homeKey, claim), signal };
    let machine: UnreferencedMachine | undefined;
    let failure: unknown;
    try {
      machine = await withAbort(
        saveAndDetach({ ...deps, home }, computer, claim, idleMs, context),
        signal,
      );
    } catch (error) {
      failure = error;
    }
    if (!machine) {
      getLogger().warn("computer.idle_trial_kept", { "computer.id": id, error: failure });
      await giveUp(deps, computer, claim);
      const delay = Math.min(RETRY_MS * 2 ** ((attempt?.number ?? 1) - 1), MAX_RETRY_MS);
      throw new RetryJobLaterError(delay, { cause: failure });
    }
    await notify(deps, computer.spaceId);
    try {
      await retryMachineCleanup(deps, machine);
    } catch (error) {
      await deps.jobs.enqueue(machineCleanupJob(machine, new Date()));
      throw error;
    }
    await deps.jobs.cancel(machineCleanupJobKey(machine.provider, machine.machineId));
  });
}
