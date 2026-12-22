import type { AgentHomeStore, JobPublisher, SandboxProvider } from "@rakazo/adapter-kit";
import {
  createAdapterContext,
  idleTrialComputerJob,
  machineCleanupJob,
  machineCleanupJobKey,
} from "@rakazo/adapter-kit";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import { stoppedComputer } from "@rakazo/core";
import type { Prisma, PrismaClient, ThreadEvents } from "@rakazo/db";
import { computerReplacementRuns, runAsSystem, runsOnComputer } from "@rakazo/db";
import { bestEffort } from "@rakazo/logging";
import { LocalAgentHomeStore } from "../storage/home.js";
import { unwrapObjectAgentHomeStore } from "../storage/home-cleanup.js";
import { RemoteDiskAgentHomeStore } from "../storage/home-remote-disk.js";
import { retryMachineCleanup } from "./machine-cleanup.js";
import { sandboxKindCapabilities, sandboxKindsWhere } from "./sandbox/sandbox-kind-capabilities.js";
import { toComputerRef } from "./screens/computer-support.js";

const DAY_MS = 86_400_000;
const SWEEP_MS = 60 * 60_000;
const CLEANUP_BACKUP_MS = 60_000;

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

async function hasSavedRevision(home: AgentHomeStore, homeKey: string, revision: string) {
  const objectStore = unwrapObjectAgentHomeStore(home);
  if (objectStore) return objectStore.hasSavedRevision(homeKey, revision);
  if (!(home instanceof LocalAgentHomeStore) || home instanceof RemoteDiskAgentHomeStore)
    return false;
  if ((await home.localRevision(homeKey)) !== revision) return false;
  const directory = await lstat(home.pathFor(homeKey)).catch((error) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  return directory?.isDirectory() === true;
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

function candidate(): Prisma.ComputerWhereInput {
  return {
    state: { in: ["stopped", "suspended"] },
    kind: {
      in: sandboxKindsWhere(
        (kind) => kind.tracksHomeBackup === true && !kind.runsOnUserMachine && !kind.perAccount,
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
    maintenanceId: null,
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

export async function scheduleIdleTrialComputer(deps: ScheduleDeps, id: string): Promise<void> {
  const idleMs = idleDuration(deps.jobs);
  if (!idleMs) return;
  await runAsSystem("schedule cleanup of an idle trial computer", async () => {
    const computer = await deps.prisma.computer.findFirst({
      where: { id, ...candidate() },
      select: { lastInteractionAt: true },
    });
    if (computer?.lastInteractionAt) {
      await deps.jobs.enqueue(
        idleTrialComputerJob(id, new Date(+computer.lastInteractionAt + idleMs)),
      );
    }
  });
}

/** Restore missed schedules and pick up existing candidates when the policy is enabled. */
export function createIdleTrialComputerSweeper(deps: ScheduleDeps): () => Promise<void> {
  let nextSweep = 0;
  return async () => {
    const idleMs = idleDuration(deps.jobs);
    const now = Date.now();
    if (!idleMs || now < nextSweep) return;
    nextSweep = now + SWEEP_MS;
    await runAsSystem("recover idle trial computer schedules", async () => {
      let after: string | undefined;
      for (;;) {
        const rows: Array<{ id: string; lastInteractionAt: Date | null }> =
          await deps.prisma.computer.findMany({
            where: { ...candidate(), ...(after && { id: { gt: after } }) },
            orderBy: { id: "asc" },
            take: 100,
            select: { id: true, lastInteractionAt: true },
          });
        for (const row of rows) {
          if (!row.lastInteractionAt) continue;
          await deps.jobs.enqueue({
            ...idleTrialComputerJob(row.id, new Date(+row.lastInteractionAt + idleMs)),
            keepExisting: true,
          });
        }
        if (rows.length < 100) return;
        after = rows.at(-1)?.id;
      }
    });
  };
}

export async function cleanUpIdleTrialComputer(deps: CleanupDeps, id: string): Promise<void> {
  const idleMs = idleDuration(deps.jobs);
  const { sandbox } = deps;
  if (!idleMs || !sandbox.deleteMachine || !sandbox.isStopped) return;
  await runAsSystem("detach a backed-up idle trial computer", async () => {
    const where = candidate();
    const before = await deps.prisma.computer.findFirst({ where: { id, ...where } });
    if (!before?.providerRef || !before.lastInteractionAt) return;
    const due = new Date(+before.lastInteractionAt + idleMs);
    if (due > new Date()) {
      await deps.jobs.enqueue(idleTrialComputerJob(id, due));
      return;
    }

    if (
      !(await sandbox.isStopped?.(
        toComputerRef(before),
        createAdapterContext(before, before.homeKey, `idle-trial-cleanup:${id}`),
      ))
    )
      return;
    // Prove the revision still exists outside the provider before locking the computer.
    if (!(await hasSavedRevision(deps.home, before.homeKey, before.homeRevision))) return;

    const machine = {
      provider: before.kind,
      machineId: before.providerRef,
      homeKey: before.homeKey,
    };
    const detached = await deps.prisma.$transaction(async (tx) => {
      // Boot claims and lease admission serialize on this row. Payment serializes on the
      // billing row so a paid period cannot be applied between the check and detachment.
      const locked = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT c.id FROM computers c
        JOIN spaces s ON s.id = c."spaceId"
        JOIN billing_accounts a ON a."organizationId" = s."organizationId"
        WHERE c.id = ${id}
        FOR UPDATE OF c, a SKIP LOCKED`;
      if (!locked.length) return false;
      const now = new Date();
      const computer = await tx.computer.findFirst({
        where: {
          id,
          ...where,
          kind: before.kind,
          providerRef: before.providerRef,
          updatedAt: before.updatedAt,
          homeKey: before.homeKey,
          homeRevision: before.homeRevision,
          homeRevisionAt: before.homeRevisionAt,
          homeStorageId: before.homeStorageId,
          homeStorageKey: before.homeStorageKey,
          homeStorageRevision: before.homeStorageRevision,
          lastInteractionAt: { lte: new Date(+now - idleMs) },
          controlHolder: "none",
          OR: [{ controlLeaseExpiresAt: null }, { controlLeaseExpiresAt: { lte: now } }],
          executionLeases: { none: { expiresAt: { gt: now } } },
          updates: { none: { status: { in: ["queued", "running"] } } },
        },
      });
      if (!computer) return false;
      const activeRun = await tx.run.findFirst({
        where: { ...computerReplacementRuns(), AND: [runsOnComputer(computer)] },
        select: { id: true },
      });
      if (activeRun) return false;
      const openStretch = await tx.computerRun.findFirst({
        where: { computerId: id, endedAt: null },
        select: { id: true },
      });
      if (openStretch) return false;
      await tx.computer.update({
        where: { id },
        data: {
          ...stoppedComputer({ machine: "gone", control: "release" }),
          screenUrl: null,
          screenGeneration: { increment: 1 },
        },
      });
      // The deletion intent and dropping the provider reference must commit together.
      await deps.jobs.enqueueIn(tx, machineCleanupJob(machine, new Date(+now + CLEANUP_BACKUP_MS)));
      return true;
    });
    if (!detached) return;

    await bestEffort(
      "notify the Space of a stopped trial computer",
      deps.events.publishSpaceChange?.(before.spaceId, "computerUpdates"),
    );
    try {
      await retryMachineCleanup(deps, machine);
    } catch (error) {
      await deps.jobs.enqueue(machineCleanupJob(machine, new Date()));
      throw error;
    }
    await deps.jobs.cancel(machineCleanupJobKey(machine.provider, machine.machineId));
  });
}

import { lstat } from "node:fs/promises";
