import type { AdapterContext, ComputerRef, SandboxProvider } from "@rakazo/adapter-kit";
import { computerAllowanceCheckJob, machineCleanupJobKey } from "@rakazo/adapter-kit";
import { abortableDelay, anySignal, deadlineSignal, stoppedComputer } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { planComputerStart, recordComputerRunEnd } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { BOOT_CLAIM_STALE_MS, ComputerBusyError } from "./computer-execution-lease.js";
import { needsWorkspaceRestore } from "./computer-recovery.js";
import type { ComputerLifecycleDeps } from "./computer-replacement.js";
import { announceComputerStatus } from "./computer-status-events.js";
import { computerStretch } from "./computer-stretch.js";
import { isSandboxDamagedError } from "./sandbox/sandbox-errors.js";
import { endTeachingWithLease } from "./screens/computer-control.js";

const ROLLBACK_TIMEOUT_MS = 30_000;

export async function rollbackProvisionedComputer(
  sandbox: SandboxProvider,
  computer: ComputerRef,
  context: AdapterContext,
  cause: unknown,
  retainForRetry: boolean,
  renew: () => Promise<boolean>,
): Promise<unknown | undefined> {
  // Cancellation during provision must still allow cleanup.
  const finished = new AbortController();
  const lost = new AbortController();
  const signal = context.signal.aborted
    ? deadlineSignal(ROLLBACK_TIMEOUT_MS, lost.signal)
    : anySignal([context.signal, lost.signal]);
  const cleanupContext = { ...context, signal };
  const renewing = keepBootClaim(renew, finished.signal, lost);
  try {
    await bestEffort(
      "release screen before rollback",
      sandbox.releaseScreen?.(computer, cleanupContext),
    );
    signal.throwIfAborted();
    if (computer.fresh && !retainForRetry) {
      if (isSandboxDamagedError(cause)) {
        await sandbox.destroy(computer, cleanupContext, { discardUnsaved: true });
      } else {
        await sandbox.destroy(computer, cleanupContext);
      }
    } else if (cause instanceof ComputerBusyError) {
      try {
        await sandbox.stop(computer, cleanupContext);
      } catch {
        signal.throwIfAborted();
        await sandbox.destroy(computer, cleanupContext);
      }
    } else {
      // Nothing on a damaged computer can be read, so only the provider's last good copy is left.
      if (isSandboxDamagedError(cause)) {
        await sandbox.stop(computer, cleanupContext, { discardUnsaved: true });
      } else {
        await sandbox.stop(computer, cleanupContext);
      }
    }
    return undefined;
  } catch (error) {
    return error;
  } finally {
    // Join an in-flight renewal before recording failure against the final stamp.
    finished.abort();
    await renewing;
  }
}

type BootClaim = {
  id: string;
  state: "booting";
  updatedAt: Date;
  providerRef: string | null;
  kind: string;
  maintenanceId: string | null;
};

/**
 * Serializes updates to a manual start's claim stamp so background renewals cannot race with
 * restoration marks, auto-recovery claims, or final persistence writes.
 */
export function createBootClaim(prisma: PrismaClient, initial: BootClaim) {
  let current = initial;
  let chain = Promise.resolve();

  const serialize = <T>(work: (claim: BootClaim) => Promise<T>): Promise<T> => {
    const next = chain.then(() => work(current));
    chain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const renew = (requireFresh = false) =>
    serialize(async (claim) => {
      const updatedAt = new Date(Math.max(Date.now(), claim.updatedAt.getTime() + 1));
      const renewed = await prisma.computer.updateMany({
        where: claim,
        data: { updatedAt },
      });
      if (!renewed.count) return "lost" as const;
      // Record the committed stamp immediately so later claim checks or rollbacks stay aligned.
      current = { ...claim, updatedAt };
      if (!requireFresh) {
        if (Date.now() - updatedAt.getTime() < BOOT_CLAIM_STALE_MS / 2) return "fresh" as const;
        const freshAt = new Date(Math.max(Date.now(), updatedAt.getTime() + 1));
        const refreshed = await prisma.computer.updateMany({
          where: current,
          data: { updatedAt: freshAt },
        });
        if (!refreshed.count) return "lost" as const;
        current = { ...current, updatedAt: freshAt };
        return "fresh" as const;
      }
      return Date.now() - updatedAt.getTime() >= BOOT_CLAIM_STALE_MS / 2
        ? ("stale" as const)
        : ("fresh" as const);
    });

  return {
    current: () => current,
    serialize,
    renewStatus: () => renew(true),
    renew: () => renew(false).then((result) => result !== "lost"),
  };
}

const RENEW_INTERVAL_MS = BOOT_CLAIM_STALE_MS / 5;
const RENEW_STALL_MS = BOOT_CLAIM_STALE_MS / 4;
const RENEW_RETRY_MS = Math.min(10_000, Math.floor(BOOT_CLAIM_STALE_MS / 30));
// Leave a 1-interval safety margin before BOOT_CLAIM_STALE_MS so a dead DB aborts before sweep.
const MAX_UNRENEWED_MS = BOOT_CLAIM_STALE_MS - RENEW_INTERVAL_MS;

/** Renews a manual start's claim stamp while `finished` is open; tolerates brief DB hiccups. */
export async function keepBootClaim(
  renew: () => Promise<"fresh" | "stale" | "lost" | boolean>,
  finished: AbortSignal,
  lost: AbortController,
) {
  let lastFreshAt = Date.now();
  let lastError: unknown;
  let delayMs = RENEW_INTERVAL_MS;
  while (!finished.aborted) {
    if (delayMs > 0) await abortableDelay(delayMs, finished);
    if (finished.aborted) return;
    const remaining = Math.max(0, lastFreshAt + MAX_UNRENEWED_MS - Date.now());
    if (remaining === 0) {
      lost.abort(lastError ?? new ComputerBusyError());
      return;
    }
    const expire = () => lost.abort(new ComputerBusyError());
    const timer = setTimeout(expire, Math.min(RENEW_STALL_MS, remaining));
    try {
      const outcome = await renew();
      if (lost.signal.aborted) return;
      if (outcome === "lost" || outcome === false) {
        expire();
        return;
      }
      lastError = undefined;
      if (outcome === "stale") {
        if (Date.now() - lastFreshAt >= MAX_UNRENEWED_MS) {
          expire();
          return;
        }
        delayMs = 0;
        continue;
      }
      lastFreshAt = Date.now();
      delayMs = RENEW_INTERVAL_MS;
    } catch (error) {
      if (finished.aborted || lost.signal.aborted) return;
      lastError = error;
      if (Date.now() - lastFreshAt >= MAX_UNRENEWED_MS) {
        lost.abort(error);
        return;
      }
      delayMs = RENEW_RETRY_MS;
    } finally {
      clearTimeout(timer);
    }
  }
}

type SizeRefusalComputer = Parameters<typeof computerStretch>[0] &
  Parameters<typeof recordComputerRunEnd>[1] &
  Parameters<typeof needsWorkspaceRestore>[0] &
  Parameters<typeof announceComputerStatus>[1] & {
    id: string;
    spaceId: string;
    controlLeaseId: string | null;
  };

/** Records a machine kept at the provider after a size check refused activation. */
export async function recordSizeRefusal(
  deps: ComputerLifecycleDeps,
  bootClaim: ReturnType<typeof createBootClaim>,
  existing: SizeRefusalComputer,
  ref: ComputerRef,
  context: AdapterContext,
  error: unknown,
  options: { observedStopped: boolean; reclaimed: boolean },
) {
  if (!(await bootClaim.renew())) return;
  const pauseError = await rollbackProvisionedComputer(
    deps.sandbox,
    ref,
    context,
    error,
    true,
    bootClaim.renew,
  );
  const pending = pauseError !== undefined;
  const machine = {
    providerRef: ref.providerRef,
    kind: ref.kind,
    ownConnection: ref.ownConnection === true,
    restorePending: needsWorkspaceRestore(existing, ref, options.reclaimed),
  };
  const attached = await deps.prisma.$transaction(async (tx) => {
    const { sizing } = computerStretch(
      existing,
      pending && !ref.size
        ? { ...ref, size: (await planComputerStart(tx, existing.id, false)).size }
        : ref,
      true,
      options.observedStopped || machine.restorePending,
    );
    const kept = await tx.computer.updateMany({
      where: bootClaim.current(),
      data: {
        ...stoppedComputer({ machine: "kept", control: "release" }),
        ...machine,
        pausePending: pending,
        // The provider may still be running, but this start never became usable.
        ...(pending && { state: "running", ...sizing, runningSizeSince: null }),
      },
    });
    if (!kept.count) return false;
    await deps.jobs.cancelIn(tx, machineCleanupJobKey(ref.kind, ref.providerRef));
    const wasStopped = options.observedStopped || ref.started === true;
    await recordComputerRunEnd(tx, existing, wasStopped ? "gone" : "stopped");
    if (pending) await deps.jobs.enqueueIn(tx, computerAllowanceCheckJob(existing.id));
    return true;
  });
  if (pending) getLogger().error("computer.plan_size_pause_failed", pauseError);
  if (attached && !pending) {
    await bestEffort(
      "announce paused computer",
      announceComputerStatus(deps, existing, "suspended"),
    );
  }
  if (attached)
    await bestEffort(
      "end teaching after computer pause",
      endTeachingWithLease(deps, existing.spaceId, existing.controlLeaseId),
    );
}
