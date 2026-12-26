import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type { AdapterContext, ComputerRef } from "@rakazo/adapter-kit";
import {
  computerAllowanceCheckJob,
  computerControlExpireJobKey,
  machineCleanupJobKey,
  SandboxAllowanceUsedError,
  SandboxRateLimitError,
  SandboxSizeUnavailableError,
  SandboxUnavailableError,
  SandboxUnresponsiveError,
} from "@rakazo/adapter-kit";
import type { ComputerSize } from "@rakazo/contracts";
import {
  COMPUTER_PLAN_SIZE_UNAVAILABLE,
  ComputerSizeSchema,
  TRIAL_COMPUTER_OVERLOADED,
} from "@rakazo/contracts";
import { ClientError, isAbortError, stoppedComputer } from "@rakazo/core";
import { parseScreenLeaseId } from "@rakazo/core/node/screen-lease";
import type { Prisma } from "@rakazo/db";
import {
  checkComputerActivation,
  claimComputerBoot,
  computerServesBot,
  parseComputerMode,
  planComputerStart,
  recordComputerRunEnd,
  recordComputerRunStart,
  runAsSystemInTransaction,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { configureComputerBrowser } from "../browser/computer-browser-install.js";
import { resolveAgentHomePath } from "../storage/home.js";
import { ObjectAgentHomeStore, unwrapObjectAgentHomeStore } from "../storage/home-object-store.js";
import { RemoteDiskAgentHomeStore } from "../storage/home-remote-disk.js";
import {
  computerOwnerLocale,
  confirmedRunning,
  readComputerSize,
  waitForComputerReady,
  waitForSuspendToSettle,
} from "./computer-boot-checks.js";
import { keepBootClaim, rollbackProvisionedComputer } from "./computer-boot-rollback.js";
import {
  BOOT_CLAIM_STALE_MS,
  ComputerBusyError,
  hasLiveForeignRunLease,
  heldByNobodyElse,
  isAbandonedLifecycleClaim,
  isLiveSuspending,
} from "./computer-execution-lease.js";
import {
  ComputerRecoveryRequiredError,
  claimAutoRecovery,
  damageRecovery,
  failedProvision,
  needsOriginalDisk,
  needsWorkspaceRestore,
  provisionRollback,
} from "./computer-recovery.js";

import type {
  ComputerLifecycleDeps,
  ComputerReplaceMode,
  ComputerUpdateProgress,
} from "./computer-replacement.js";
import { retireComputer } from "./computer-replacement.js";
import { applyHomeImports, restoreDisk } from "./computer-snapshots.js";
import { announceComputerStatus } from "./computer-status-events.js";
import { computerStretch } from "./computer-stretch.js";
import {
  ensureComputerWorkspaceLayout,
  removeDeletedBotWorkspaces,
  restoreComputerWorkspace,
} from "./computer-workspace.js";
import { computerAllowance, scheduleAllowanceDeadlines } from "./sandbox/sandbox-allowance.js";
import {
  isSandboxDamagedError,
  isSandboxPausedError,
  isSandboxUnsafeStopError,
} from "./sandbox/sandbox-errors.js";
import { sandboxKindCapabilities } from "./sandbox/sandbox-kind-capabilities.js";
import {
  controlExpiryContext,
  endTeachingWithLease,
  expireComputerControl,
  hasActiveComputerControl,
  revokeOnResume,
  revokeScreenControl,
} from "./screens/computer-control.js";
import { toComputerRef } from "./screens/computer-support.js";

export {
  acquireComputerExecutionLease,
  acquireDedicatedScreenLeaseFence,
  ComputerBusyError,
  type ComputerExecutionLease,
  computerReplacementRuns,
  EXECUTION_LEASE_MS,
  hasForeignExecutionLease,
  holdComputerExecutionLeaseForTakeover,
  isAbandonedLifecycleClaim,
  releaseComputerExecutionLease,
  renewComputerExecutionLease,
  screenLeaseIdForRun,
  waitForRunComputerLease,
} from "./computer-execution-lease.js";
export { ComputerRecoveryRequiredError } from "./computer-recovery.js";
export {
  type ComputerReplaceMode,
  ComputerSpaceDeletingError,
  rollbackSuspension,
} from "./computer-replacement.js";

class ComputerSizeUnknownError extends SandboxUnavailableError {}

class ComputerPlanSizeUnavailableError extends ClientError {
  constructor() {
    super("SERVICE_UNAVAILABLE", COMPUTER_PLAN_SIZE_UNAVAILABLE, "COMPUTER_PLAN_SIZE_UNAVAILABLE");
  }
}

export { toComputerRef } from "./screens/computer-support.js";

export async function provisionComputer(
  deps: ComputerLifecycleDeps,
  target: string | { id: string; kind: string; providerRef: string | null },
  context: AdapterContext,
  controlHolder: "bot" | "none" = "none",
  onProgress?: ComputerUpdateProgress,
): Promise<ComputerRef> {
  const computerId = typeof target === "string" ? target : target.id;
  const started = performance.now();
  let providerReadyMs = 0;
  let preparationMs = 0;
  const prepare = async (ref: ComputerRef) => {
    const start = performance.now();
    try {
      await deps.sandbox.prepare(ref, context);
    } finally {
      preparationMs += performance.now() - start;
    }
  };
  const log = getLogger().child({ "computer.id": computerId, "run.id": context.runId });
  const logProvisioned = (ref: ComputerRef, operation: "create" | "resume" | "reuse") =>
    log.info("computer.provisioned", {
      provider: ref.kind,
      operation,
      durationMs: Math.round(performance.now() - started),
      providerReadyMs: Math.round(providerReadyMs),
      preparationMs: Math.round(preparationMs),
    });
  let existing = await deps.prisma.computer.findUniqueOrThrow({ where: { id: computerId } });
  if (existing.scopeKey?.startsWith("inactive:"))
    throw new ClientError("CONFLICT", "Máy bot thuộc chế độ cũ.", "COMPUTER_MODE_INACTIVE");
  await deps.sandbox.assertProvisionAllowed?.(existing.homeKey, context);
  // A refusal reaches the bot only as "Computer is busy", so the cause is logged here.
  const busy = (reason: string) => {
    log.warn("computer.busy", {
      reason,
      // As last read; a refused conditional claim means the row has since changed.
      "computer.observed_state": existing.state,
      "bot.id": context.botId,
      durationMs: Math.round(performance.now() - started),
    });
    return new ComputerBusyError();
  };
  // A run that needs the computer while it goes to sleep holds its execution lease, which turns
  // the sleep back after its checkpoint; past that point the stop finishes and the run resumes it.
  if (isLiveSuspending(existing)) {
    const settled = await waitForSuspendToSettle(deps.prisma, existing, context);
    if (!settled) throw busy("not_ready");
    context.signal.throwIfAborted();
    existing = settled;
  }
  if (existing.state === "quarantined") throw new ComputerRecoveryRequiredError();
  if (existing.maintenanceId && existing.maintenanceId !== context.operationId)
    throw busy("maintenance");
  let pendingRevoke: string | undefined;
  if (existing.controlLeaseId && !hasActiveComputerControl(existing)) {
    const leaseId = existing.controlLeaseId;
    try {
      if (revokeOnResume(existing)) pendingRevoke = leaseId;
      else await expireComputerControl(deps, existing.id, leaseId);
    } catch (error) {
      // Expiry fenced the lease, but a paused guest cannot revoke its input until resumed.
      if (!isSandboxPausedError(error)) throw error;
      pendingRevoke = leaseId;
    }
    existing = await deps.prisma.computer.findUniqueOrThrow({ where: { id: computerId } });
    if (
      pendingRevoke &&
      (existing.controlLeaseId !== pendingRevoke || existing.controlLeaseExpiresAt?.getTime() !== 0)
    )
      throw busy("control_changed");
    if (!pendingRevoke && existing.controlLeaseId && !hasActiveComputerControl(existing)) {
      throw new Error("computer control revocation is still in progress");
    }
  }
  // A request authorized for a live screen or file must not cross over to another guest.
  if (
    typeof target !== "string" &&
    (existing.state !== "running" ||
      target.kind !== existing.kind ||
      target.providerRef !== existing.providerRef)
  )
    throw busy("running_claim_lost");
  const homePath = resolveAgentHomePath(deps.home, existing.homeKey, deps.dataDir ?? "./data");
  const startKind =
    (await deps.sandbox.provisionKind?.(existing.homeKey, context)) ?? existing.kind;
  const ownConnection = (await deps.sandbox.ownConnection?.(existing.homeKey, context)) ?? false;
  if (
    existing.savedDiskRef &&
    (existing.providerRef || ownConnection || existing.kind !== startKind)
  )
    throw new ComputerRecoveryRequiredError();
  const { size, trial, browser, plan } = await planComputerStart(
    deps.prisma,
    computerId,
    existing.state === "running" ? existing.ownConnection : ownConnection,
  );
  let allowance = await computerAllowance(deps, {
    ownConnection: existing.state === "running" ? existing.ownConnection : ownConnection,
    spaceId: existing.spaceId,
    kind: existing.state === "running" ? existing.kind : startKind,
  });
  if (allowance?.refusal) throw new SandboxAllowanceUsedError(allowance.refusal);
  const metered = (kind: string) =>
    allowance?.creditCents !== undefined && sandboxKindCapabilities(kind).sizedUsage === true;
  if (existing.state === "running" && existing.pausePending) {
    const recorded = ComputerSizeSchema.safeParse(existing.runningSize).data;
    if (await exceedsPlanSize({ ...toComputerRef(existing), size: recorded }))
      throw new ComputerPlanSizeUnavailableError();
    throw new ComputerSizeUnknownError();
  }
  const refreshAllowanceDeadlines = (ref: ComputerRef) =>
    bestEffort(
      "schedule prepaid computer deadlines",
      computerAllowance(deps, { spaceId: existing.spaceId, kind: ref.kind }).then((current) =>
        current ? scheduleAllowanceDeadlines(deps, current) : undefined,
      ),
    );
  async function exceedsPlanSize(ref: ComputerRef, tx: Prisma.TransactionClient = deps.prisma) {
    if (!ref.size || !metered(ref.kind)) return false;
    const { creditSizeLimit } = await planComputerStart(tx, computerId, ref.ownConnection);
    return (
      creditSizeLimit !== undefined &&
      ComputerSizeSchema.options.indexOf(ref.size) >
        ComputerSizeSchema.options.indexOf(creditSizeLimit)
    );
  }

  let observedStopped = false;
  let refusedRunning: ComputerRef | undefined;
  // Re-provisioning a live computer enters booting and revokes its screen URLs.
  // A provider-confirmed live reference needs setup, not a new lifecycle claim.
  if (
    !pendingRevoke &&
    existing.state === "running" &&
    existing.providerRef &&
    !existing.restorePending &&
    deps.sandbox.isRunning
  ) {
    let ref: ComputerRef = { ...toComputerRef(existing), startSize: size, trial };
    const checking = performance.now();
    const running = await confirmedRunning(deps.sandbox, ref, context);
    providerReadyMs += performance.now() - checking;
    observedStopped = running === false;
    if (running === undefined && (metered(ref.kind) || browser || existing.hasOptionalBrowser)) {
      // Check before connect can wake the guest. A failed probe alone cannot authorize closing live tabs.
      observedStopped =
        (await bestEffort("check stopped computer", deps.sandbox.isStopped?.(ref, context))) ===
        true;
      context.signal.throwIfAborted();
    }
    const checkSize = metered(ref.kind);
    if (running && checkSize) {
      const confirmed = await readComputerSize(deps.sandbox, ref, context, 1);
      ref = { ...ref, size: confirmed ?? ComputerSizeSchema.safeParse(existing.runningSize).data };
      if (!ref.size || (await exceedsPlanSize(ref))) refusedRunning = ref;
    }
    if (running && !refusedRunning) {
      context.signal.throwIfAborted();
      const { runningSince, sizing } = checkSize
        ? computerStretch(existing, ref, true)
        : { runningSince: existing.runningSince ?? new Date(), sizing: {} };
      const retained = await deps.prisma.computer.updateMany({
        where: {
          id: computerId,
          state: "running",
          providerRef: existing.providerRef,
          kind: existing.kind,
          screenGeneration: existing.screenGeneration,
          maintenanceId: existing.maintenanceId ?? null,
          ...(checkSize && {
            runningSince: existing.runningSince,
            runningSize: existing.runningSize,
            pausePending: false,
          }),
          ...(context.botId ? { AND: [computerServesBot(context.botId)] } : {}),
        },
        data: {
          updatedAt: new Date(),
          runningSince,
          ...sizing,
          ...(!existing.maintenanceId &&
            sandboxKindCapabilities(existing.kind).diskSnapshots && {
              lastInteractionAt: new Date(),
            }),
        },
      });
      if (retained.count !== 1) throw busy("running_claim_lost");
      await recordComputerRunStart(deps.prisma, { ...existing, ...sizing }, runningSince);
      if ("runningSize" in sizing && allowance?.prepaidEndsAt) await refreshAllowanceDeadlines(ref);
      if (typeof target !== "string") return ref;
      try {
        await prepare(ref);
        await ensureComputerWorkspaceLayout(
          deps.sandbox,
          ref,
          parseComputerMode(existing.scope),
          context.botId,
          context,
        );
        logProvisioned(ref, "reuse");
        return ref;
      } catch (error) {
        // Only the reconnect claim below can stop a damaged system back to its last good copy.
        if (!isSandboxDamagedError(error)) throw error;
        context.signal.throwIfAborted();
      }
    }
  }

  if (existing.state === "running" && !refusedRunning) {
    allowance = await computerAllowance(deps, {
      spaceId: existing.spaceId,
      kind: startKind,
      ownConnection,
    });
    if (allowance?.refusal) throw new SandboxAllowanceUsedError(allowance.refusal);
  }

  // Fence reclaim on the pre-wait stamp so concurrent callers cannot both provision.
  // A lease-less boot may outlast the poll. Only reclaim one already stale before waiting.
  const reclaimStamp = existing.state === "booting" ? existing.updatedAt : null;
  const bootClaimIsStale = isAbandonedLifecycleClaim(reclaimStamp);
  const bootLease = context.screenLeaseId ? parseScreenLeaseId(context.screenLeaseId) : null;
  // Team runs can heartbeat while waiting to use the computer. Its execution leases, not
  // those worker leases, identify who may still be provisioning it.
  const usesTeamBootLease = existing.scope === "team" && bootLease !== null;
  // Idle stop does not refresh updatedAt while checkpointing or waiting on provider stop.
  // A live suspend can therefore age across the TTL during the ready wait; only reclaim
  // stamps that were already abandoned when we first saw them, matching booting reclaim.
  const suspendStamp = existing.state === "suspending" ? existing.updatedAt : null;
  const suspendClaimIsStale = suspendStamp !== null && isAbandonedLifecycleClaim(suspendStamp);
  // A fresh booting claim cannot be reclaimed, so fail without waiting.
  if (existing.state === "booting" && reclaimStamp !== null && !bootClaimIsStale) {
    throw busy("boot_in_progress");
  }
  if (
    existing.state === "booting" &&
    !usesTeamBootLease &&
    (await hasLiveForeignRunLease(deps.prisma, existing, context.runId))
  ) {
    throw busy("boot_by_live_run");
  }
  if ((existing.state === "booting" && !usesTeamBootLease) || existing.state === "suspending") {
    existing = await waitForComputerReady(deps.prisma, computerId, context);
  }
  const resumeOnly = needsOriginalDisk(existing);
  if (resumeOnly && startKind !== existing.kind) throw new ComputerRecoveryRequiredError();
  // Team recovery uses the execution lease fence in the conditional claim below.
  // A waiting run's worker lease alone does not hold the computer.
  const staleSuspending =
    existing.state === "suspending" &&
    suspendClaimIsStale &&
    (existing.scope === "team" ||
      !(await hasLiveForeignRunLease(deps.prisma, existing, context.runId)));
  if (
    !staleSuspending &&
    !["running", "stopped", "suspended", "error", "booting"].includes(existing.state)
  ) {
    throw busy("not_ready");
  }
  // Waited for suspending (or similar) and landed on booting we never stamped: another
  // caller owns that boot. Do not adopt its updatedAt / previousRef and double-provision.
  if (existing.state === "booting" && reclaimStamp === null) {
    throw busy("boot_by_other");
  }
  // We came to reclaim abandoned booting; if another caller already activated, do not fall
  // through into reconnect (that would provision again under their providerRef).
  if (reclaimStamp !== null && existing.state === "running") {
    throw busy("started_by_other");
  }
  // Stamp age is only a lower bound. Dedicated / lease-less boots can provision longer than
  // BOOT_CLAIM_STALE_MS; a heartbeating foreign run lease means the holder is still alive.
  if (
    existing.state === "booting" &&
    reclaimStamp !== null &&
    !usesTeamBootLease &&
    (await hasLiveForeignRunLease(deps.prisma, existing, context.runId))
  ) {
    throw busy("reclaim_blocked_by_live_run");
  }

  const reconnecting =
    Boolean(existing.providerRef) &&
    (existing.state === "running" || existing.state === "suspending");
  // A reconnect can allocate a replacement. Fence it with the observed provider reference.
  const previousRef = {
    providerRef: existing.providerRef,
    kind: existing.kind,
    savedDiskRef: existing.savedDiskRef,
  };
  // Reclaim only the observed stamp without a live lease, or two callers could provision.
  const claimWhere =
    existing.state === "booting" || existing.state === "suspending"
      ? {
          state: existing.state,
          updatedAt: existing.state === "booting" ? reclaimStamp! : suspendStamp!,
          ...(existing.state === "suspending" ? previousRef : {}),
          ...heldByNobodyElse(bootLease),
        }
      : {
          state: existing.state,
          ...previousRef,
          ...(existing.state === "running" && { pausePending: false }),
        };
  // Choose the claim stamp before writing so a concurrent reclaim cannot make us adopt its
  // updatedAt on a follow-up read (which would let our activation overwrite the newer owner).
  // Advance past the observed stamp even when Date.now() equals it (same ms or clock skew);
  // otherwise a booting self-transition would leave the CAS token unchanged and a second
  // worker that observed the same stamp could also claim and provision.
  const observedStamp = reclaimStamp ?? suspendStamp ?? existing.updatedAt;
  const claimStamp = new Date(Math.max(Date.now(), observedStamp.getTime() + 1));
  const claimed = await claimComputerBoot(deps.prisma, plan, {
    where: {
      id: computerId,
      ...claimWhere,
      ...(pendingRevoke && { controlLeaseId: pendingRevoke, controlLeaseExpiresAt: new Date(0) }),
      // A start this one reclaims from may have marked its new machine since it was read.
      restorePending: existing.restorePending,
      maintenanceId: existing.maintenanceId ?? null,
      ...(context.botId ? { AND: [computerServesBot(context.botId)] } : {}),
    },
    data: {
      state: "booting",
      updatedAt: claimStamp,
      ...(browser ? { hasOptionalBrowser: true } : {}),
    },
  });
  if (claimed.count !== 1) {
    if (
      existing.providerRef &&
      typeof target === "string" &&
      sandboxKindCapabilities(existing.kind).diskSnapshots &&
      (
        await deps.prisma.computer.findUnique({
          where: { id: computerId },
          select: { savedDiskRef: true },
        })
      )?.savedDiskRef
    )
      return provisionComputer(deps, target, context, controlHolder, onProgress);
    throw busy("claim_lost");
  }
  const restoreTag = existing.savedDiskRef ? randomUUID() : undefined;
  let bootClaim = {
    id: computerId,
    state: "booting" as const,
    updatedAt: claimStamp,
    ...previousRef,
    maintenanceId: existing.maintenanceId ?? null,
  };
  const renewBootClaim = async () => {
    const updatedAt = new Date(Math.max(Date.now(), bootClaim.updatedAt.getTime() + 1));
    const renewed = await deps.prisma.computer.updateMany({
      where: bootClaim,
      data: { updatedAt },
    });
    if (!renewed.count || Date.now() - updatedAt.getTime() >= BOOT_CLAIM_STALE_MS / 2) return false;
    bootClaim = { ...bootClaim, updatedAt };
    return true;
  };
  // Manual starts have no run heartbeat. Renew their claim through slow provider calls and
  // preparation, then join the last renewal before activation or rollback uses its stamp.
  const prepared = new AbortController();
  const lost = new AbortController();
  const renewing = keepBootClaim(renewBootClaim, prepared.signal, lost);
  let provisioned: ComputerRef | undefined;
  let recoverySpent = false;
  let incomplete = false;
  let browserSetupPending = false;
  try {
    if (refusedRunning) {
      provisioned = refusedRunning;
      throw refusedRunning.size
        ? new ComputerPlanSizeUnavailableError()
        : new ComputerSizeUnknownError();
    }
    // A computer that mounts the server's home boots on the object store's cached copy, so that
    // copy must hold the stored revision before provision. The kind is the one provision will
    // produce; any other computer downloads the revision only if a replacement restores it below.
    // Only the reconnect of a computer that mounts it may find its live copy there.
    const cache = deps.home instanceof ObjectAgentHomeStore ? deps.home : undefined;
    const remoteDisk = deps.home instanceof RemoteDiskAgentHomeStore ? deps.home : undefined;
    const objectCache = unwrapObjectAgentHomeStore(deps.home);
    // Once this start holds the claim and before anything recreates the folder, so a deleted
    // cache comes back downloaded, never as an empty folder taken for the stored revision.
    await objectCache?.forgetMissingCache(existing.homeKey);
    const hydrated =
      (cache !== undefined || remoteDisk !== undefined) &&
      sandboxKindCapabilities(
        (await deps.sandbox.provisionKind?.(existing.homeKey, context)) ??
          deps.sandbox.describe().id,
      ).serverHomeMount === "always";
    if (hydrated) {
      const mount =
        reconnecting && sandboxKindCapabilities(existing.kind).serverHomeMount === "always"
          ? "reconnect"
          : "fresh";
      if (cache) await cache.hydrate(existing.homeKey, { mount });
      else if (remoteDisk) await remoteDisk.hydrate(existing.homeKey, context, { mount });
    }
    await mkdir(homePath, { recursive: true });
    await onProgress?.("recreating");
    const owner = await computerOwnerLocale(deps.prisma, existing.userId);
    const provisionAt = (startSize: ComputerSize | undefined, useTrial = trial) =>
      getLogger().withContext(
        { "computer.id": computerId, "run.id": context.runId, previousState: existing.state },
        () =>
          deps.sandbox.provision(
            {
              botId: existing.homeKey,
              homePath,
              providerRef: existing.providerRef ?? undefined,
              providerKind: existing.kind,
              ...(resumeOnly && { resumeOnly }),
              // A save from an older release has no time; the provider keeps its own state then.
              savedAt:
                existing.homeRevision === "empty"
                  ? undefined
                  : (existing.homeRevisionAt ?? undefined),
              size: startSize,
              ...(plan && { plan }),
              ...(useTrial ? { trial: true } : {}),
              ...owner,
            },
            context,
          ),
      );
    const requestMachine = async () => {
      const start = performance.now();
      try {
        if (restoreTag)
          return await restoreDisk(deps, existing, trial ? "small" : size, restoreTag);
        return await provisionAt(size, trial);
      } catch (error) {
        // A provider that cannot move the computer to the plan's size starts it at the size it has.
        if (restoreTag || trial || !(error instanceof SandboxSizeUnavailableError)) throw error;
        log.warn("computer.size_unavailable", { size, reason: error.reason });
        return await provisionAt(undefined, false);
      } finally {
        providerReadyMs += performance.now() - start;
      }
    };
    const provision = async () => {
      const machine = await requestMachine();
      // A slow provider may have returned the same guest a successor has already resumed.
      if (isAbandonedLifecycleClaim(bootClaim.updatedAt) && !(await renewBootClaim()))
        throw busy("boot_claim_lost");
      return machine;
    };
    // A new machine under the stored name, or any machine of a reclaimed boot, is incomplete until
    // restored. Mark it as soon as the provider returns it, so a start that fails or dies after that
    // point leaves the row marked; a failed start records the mark even if this write did not land.
    const markReplacement = async (next: ComputerRef) => {
      const sameDisk = next.providerRef === existing.providerRef && next.kind === existing.kind;
      if (resumeOnly) {
        if (next.fresh || !sameDisk) throw new ComputerRecoveryRequiredError();
        return;
      }
      if (restoreTag) return;
      if (reclaimStamp === null && !(next.fresh === true && sameDisk)) return;
      incomplete = true;
      const claim = await deps.prisma.computer.updateMany({
        where: bootClaim,
        data: { restorePending: true, updatedAt: bootClaim.updatedAt },
      });
      if (claim.count !== 1) throw busy("restore_claim_lost");
    };
    // Damage can surface in any setup command, not only in prepare, so all of setup is retried.
    const setUp = async (current: ComputerRef) => {
      await prepare(current);
      // Provision chooses its kind again, so a host change since the check above can mount a
      // cache that was not brought up to date. Failing rolls this computer back; the next start
      // downloads.
      if (
        (cache || remoteDisk) &&
        !hydrated &&
        sandboxKindCapabilities(current.kind).serverHomeMount === "always"
      )
        throw new Error("Computer host changed while it was starting");
      const restores =
        !resumeOnly &&
        (restoreTag
          ? existing.restorePending
          : needsWorkspaceRestore(existing, current, reclaimStamp !== null));
      if (restores) {
        await onProgress?.("restoring");
        await restoreComputerWorkspace(deps.home, deps.sandbox, existing.homeKey, current, context);
      }
      if (!restores && existing.pendingHomeFiles?.length)
        await applyHomeImports(deps, existing, current, context);
      await onProgress?.("reconnecting");
      await ensureComputerWorkspaceLayout(
        deps.sandbox,
        current,
        parseComputerMode(existing.scope),
        context.botId,
        context,
      );
      return restores;
    };
    const provisionChecked = async () => {
      const recovery = provisioned !== undefined;
      let ref = await provision();
      provisioned = ref;
      // Recovery can also switch connections. Recheck the payer before using the new machine.
      if (recovery || (ref.ownConnection === true) !== ownConnection || ref.kind !== startKind) {
        allowance = await computerAllowance(deps, {
          spaceId: existing.spaceId,
          kind: ref.kind,
          ownConnection: ref.ownConnection,
        });
        if (allowance?.refusal) throw new SandboxAllowanceUsedError(allowance.refusal);
      }
      await markReplacement(ref);
      if (metered(ref.kind) && !ref.size) {
        const confirmed = await readComputerSize(
          deps.sandbox,
          { ...ref, startSize: size, trial },
          context,
          2,
        );
        if (!confirmed) throw new ComputerSizeUnknownError();
        provisioned = ref = { ...ref, size: confirmed };
      }
      if (await exceedsPlanSize(ref)) throw new ComputerPlanSizeUnavailableError();
      return ref;
    };
    let ref = await provisionChecked();
    if (
      pendingRevoke &&
      !ref.fresh &&
      existing.providerRef === ref.providerRef &&
      existing.kind === ref.kind
    ) {
      await revokeScreenControl(deps, existing, controlExpiryContext(existing), pendingRevoke, {
        clearGoneRef: false,
      });
    }
    let replacement: boolean;
    try {
      replacement = await setUp(ref);
    } catch (error) {
      if (restoreTag || !isSandboxDamagedError(error)) throw error;
      const recovery = damageRecovery(existing, ref);
      if (
        recovery === "quarantine" ||
        !(await claimAutoRecovery(deps.prisma, existing, bootClaim.updatedAt))
      ) {
        recoverySpent = true;
        throw error;
      }
      // Stopping keeps the provider's last good copy of a system that can no longer run anything,
      // and starting again resumes it, or replaces it from the saved workspace when that is newer.
      log.warn("computer.auto_recover", { provider: ref.kind, step: "stop", error });
      try {
        // A computer this call just created holds nothing yet; make another rather than leave
        // it behind while starting again would create a second one.
        if (recovery === "destroy")
          await deps.sandbox.destroy(ref, context, { discardUnsaved: true });
        else await deps.sandbox.stop(ref, context, { discardUnsaved: true });
        ref = await provisionChecked();
        replacement = await setUp(ref);
      } catch (failure) {
        log.warn("computer.auto_recover", { provider: ref.kind, step: "failed", error: failure });
        // Only damage that outlived the recovery parks the computer; any other failure on the
        // way, such as a provider outage, is reported as itself and the next start tries again.
        recoverySpent = isSandboxDamagedError(failure);
        throw failure;
      }
      log.warn("computer.auto_recover", {
        provider: ref.kind,
        step: "recovered",
        operation: ref.fresh ? "replaced" : "resumed",
      });
    }
    // Bots deleted while this computer was not running could not remove their folders then.
    // Skip only plain reconnects; a provider may start or replace the computer during one.
    const startedComputer = !reconnecting || replacement || ref.started === true;
    // Some providers resume in connect() without reporting started on the returned reference.
    const applyBrowser =
      (startedComputer || observedStopped) && (browser || existing.hasOptionalBrowser);
    if (applyBrowser) {
      browserSetupPending = true;
      // Reserve time for cleanup and activation before another caller can reclaim this boot.
      const remaining = BOOT_CLAIM_STALE_MS - Math.ceil(performance.now() - started) - 30_000;
      await configureComputerBrowser(deps.sandbox, ref, browser, context, remaining);
      browserSetupPending = false;
    }
    if (existing.scope === "team" && startedComputer) {
      await removeDeletedBotWorkspaces(deps, ref, existing.spaceId, context).catch((error) => {
        // The run's cancellation cut it short; the next boot retries the cleanup.
        if (context.signal.aborted && isCancellation(error, context.signal)) return;
        getLogger().error("team bot folder cleanup", error);
      });
    }
    const activeControl = hasActiveComputerControl(existing);
    const checkSize = metered(ref.kind);
    const { runningSince, sizing } = computerStretch(
      existing,
      ref,
      checkSize,
      replacement || (checkSize && observedStopped),
    );
    const recordStart = (client: Prisma.TransactionClient) =>
      recordComputerRunStart(
        client,
        {
          ...existing,
          ...sizing,
          kind: ref.kind,
          providerRef: ref.providerRef,
          ownConnection: ref.ownConnection === true,
        },
        runningSince,
        existing.state === "running" ? "gone" : "reconciled",
      );
    prepared.abort();
    await renewing;
    lost.signal.throwIfAborted();
    // Store the running machine and cancel its cleanup job atomically.
    const activated = await deps.prisma.$transaction(async (tx) => {
      if (await exceedsPlanSize(ref, tx)) throw new ComputerPlanSizeUnavailableError();
      // Another Space may have taken the slot while the provider outlived the boot claim.
      await checkComputerActivation(tx, computerId, plan, Boolean(allowance?.prepaidEndsAt));
      // Provisioning can outlast the remaining credits. Check after taking the organization's
      // slot lock, with visibility of usage from every Space.
      if (allowance?.prepaidEndsAt) {
        const current = await runAsSystemInTransaction(
          tx,
          "check shared credits before computer activation",
          () =>
            computerAllowance(
              { prisma: tx, sandbox: deps.sandbox },
              { spaceId: existing.spaceId, kind: ref.kind, ownConnection: ref.ownConnection },
            ),
        );
        if (current?.refusal) throw new SandboxAllowanceUsedError(current.refusal);
      }
      const stored = await tx.computer.updateMany({
        where: {
          ...bootClaim,
          ...(sandboxKindCapabilities(existing.kind).diskSnapshots && {
            pendingHomeFiles: { equals: existing.pendingHomeFiles },
            homeStorageRevision: existing.homeStorageRevision,
          }),
          ...(context.botId ? { AND: [computerServesBot(context.botId)] } : {}),
        },
        data: {
          state: "running",
          ...(applyBrowser && !browser ? { hasOptionalBrowser: false } : {}),
          providerRef: ref.providerRef,
          kind: ref.kind,
          ownConnection: ref.ownConnection === true,
          restorePending: false,
          ...(existing.pendingHomeFiles?.length && { pendingHomeFiles: [] }),
          ...(restoreTag && { savedDiskRef: null }),
          ...(sandboxKindCapabilities(ref.kind).tracksHomeBackup && {
            homeBackupPendingAt: runningSince,
            ...(!existing.maintenanceId && { lastInteractionAt: runningSince }),
          }),
          ...(existing.pausePending && { pausePending: false }),
          runningSince,
          ...sizing,
          ...(!reconnecting || pendingRevoke
            ? {
                controlHolder: activeControl ? "user" : controlHolder,
                ...(!activeControl
                  ? {
                      controlLeaseId: null,
                      controlUserId: null,
                      controlLeaseExpiresAt: null,
                      controlBotId: null,
                    }
                  : {}),
              }
            : {}),
        },
      });
      if (stored.count === 1 && allowance?.prepaidEndsAt) {
        // The next activation and the stop job must both see the new spending rate.
        await recordStart(tx);
        await deps.jobs.enqueueIn(tx, computerAllowanceCheckJob(computerId));
      }
      if (stored.count === 1) {
        await deps.jobs.cancelIn(tx, machineCleanupJobKey(ref.kind, ref.providerRef));
        if (restoreTag) await deps.jobs.cancelIn(tx, `computer.disk-backup:${restoreTag}`);
        if (pendingRevoke)
          await deps.jobs.cancelIn(tx, computerControlExpireJobKey(computerId, pendingRevoke));
      }
      return stored;
    });
    if (activated.count !== 1) {
      throw busy("activation_lost");
    }
    if (context.runId && startedComputer) {
      await bestEffort(
        "announce running computer",
        announceComputerStatus(deps, existing, "running"),
      );
    }
    // A start clears a lapsed lease it found; the recording made under it ends with it.
    if ((!reconnecting || pendingRevoke) && !activeControl) {
      await endTeachingWithLease(deps, existing.spaceId, existing.controlLeaseId);
    }
    if (allowance?.prepaidEndsAt) await refreshAllowanceDeadlines(ref);
    else await recordStart(deps.prisma);
    logProvisioned(ref, replacement ? "create" : ref.started ? "resume" : "reuse");
    return { ...ref, startSize: size, ...(trial ? { trial: true } : {}) };
  } catch (error) {
    prepared.abort();
    await renewing;
    log.warn("computer.provision_failed", {
      provider: existing.kind,
      durationMs: Math.round(performance.now() - started),
      error,
    });
    if (
      !restoreTag &&
      provisioned &&
      (error instanceof ComputerPlanSizeUnavailableError ||
        error instanceof ComputerSizeUnknownError)
    ) {
      if (!(await renewBootClaim())) throw error;
      const ref = provisioned;
      const pauseError = await rollbackProvisionedComputer(
        deps.sandbox,
        ref,
        context,
        error,
        true,
        renewBootClaim,
      );
      const pending = pauseError !== undefined;
      const machine = {
        providerRef: ref.providerRef,
        kind: ref.kind,
        ownConnection: ref.ownConnection === true,
        restorePending: needsWorkspaceRestore(existing, ref, reclaimStamp !== null),
      };
      const attached = await deps.prisma.$transaction(async (tx) => {
        const { sizing } = computerStretch(
          existing,
          pending && !ref.size
            ? { ...ref, size: (await planComputerStart(tx, computerId, false)).size }
            : ref,
          true,
          observedStopped || machine.restorePending,
        );
        const kept = await tx.computer.updateMany({
          where: bootClaim,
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
        const wasStopped = observedStopped || ref.started === true;
        await recordComputerRunEnd(tx, existing, wasStopped ? "gone" : "stopped");
        if (pending) await deps.jobs.enqueueIn(tx, computerAllowanceCheckJob(computerId));
        return true;
      });
      if (pending) log.error("computer.plan_size_pause_failed", pauseError);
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
      throw error;
    }
    // The one automatic recovery was spent or failed, so this machine waits for Recover.
    const damaged =
      error instanceof ComputerRecoveryRequiredError ||
      (recoverySpent && isSandboxDamagedError(error));
    const keepLive =
      reconnecting && !browserSetupPending && !(error instanceof SandboxAllowanceUsedError);
    // A first start has no previous guest to displace. Park its partial download
    // on disk for the next attempt, keeping the cleanup job until the reference is stored.
    const retainForRetry =
      !restoreTag &&
      browserSetupPending &&
      !existing.providerRef &&
      provisioned?.fresh === true &&
      !isSandboxDamagedError(error);
    const rollback = provisionRollback(provisioned, keepLive, damaged);
    // Fence the provider side effects too. A stale failure must never stop the new owner's
    // guest, and a claim near expiry needs time to finish cleanup before another boot.
    if (rollback && !(await renewBootClaim())) throw error;
    const rollbackError = rollback
      ? await rollbackProvisionedComputer(
          deps.sandbox,
          rollback,
          context,
          error,
          retainForRetry,
          renewBootClaim,
        )
      : undefined;
    const { kept, releaseControl, data } = failedProvision(existing, {
      provisioned,
      reconnecting: keepLive,
      pendingRevoke: Boolean(pendingRevoke),
      incomplete,
      damaged,
      unsafeStop: isSandboxUnsafeStopError(error) || isSandboxUnsafeStopError(rollbackError),
      rollbackFailed: Boolean(rollbackError),
      retainForRetry,
      reclaimed: reclaimStamp !== null,
    });
    const pendingPause = !restoreTag && kept && rollbackError && data.state === "error";
    let released = false;
    try {
      await deps.prisma.$transaction(async (tx) => {
        const recorded = await tx.computer.updateMany({
          where: bootClaim,
          data: restoreTag
            ? stoppedComputer({ machine: "gone", control: "keep" })
            : pendingPause
              ? { ...data, pausePending: true, runningSince: null }
              : data,
        });
        released = releaseControl && recorded.count === 1;
        if (pendingPause && recorded.count === 1)
          await deps.jobs.enqueueIn(tx, computerAllowanceCheckJob(computerId));
        // Stored, so its record goes too. One this write did not store keeps its record.
        if (!restoreTag && kept && recorded.count === 1)
          await deps.jobs.cancelIn(tx, machineCleanupJobKey(kept.kind, kept.providerRef));
      });
    } catch (recordError) {
      throw new AggregateError(
        [error, ...(rollbackError ? [rollbackError] : []), recordError],
        "Computer provisioning failed and its failure could not be recorded",
      );
    }
    if (released)
      await bestEffort(
        "teaching recording of a damaged computer",
        endTeachingWithLease(deps, existing.spaceId, existing.controlLeaseId),
      );
    if (
      trial &&
      size === "small" &&
      ((error instanceof SandboxSizeUnavailableError && error.reason === "too_small") ||
        (error instanceof SandboxUnresponsiveError && error.reason !== undefined))
    ) {
      throw new ClientError(
        "SERVICE_UNAVAILABLE",
        TRIAL_COMPUTER_OVERLOADED,
        "TRIAL_COMPUTER_OVERLOADED",
        { cause: error },
      );
    }
    if (rollbackError) {
      // The provider was still down for the cleanup, which adds nothing to why the start failed.
      if (
        rollbackError instanceof SandboxUnresponsiveError ||
        rollbackError instanceof SandboxUnavailableError ||
        rollbackError instanceof SandboxRateLimitError
      ) {
        log.warn("computer.rollback_failed", { provider: provisioned?.kind, error: rollbackError });
        throw error;
      }
      throw new AggregateError(
        [error, rollbackError],
        "Computer provisioning failed and its sandbox could not be rolled back",
      );
    }
    throw error;
  }
}

export async function replaceComputer(
  deps: ComputerLifecycleDeps,
  computerId: string,
  mode: ComputerReplaceMode,
  context: AdapterContext,
  controlHolder: "bot" | "none" = "none",
  onProgress?: ComputerUpdateProgress,
  options?: { handBackIdleTakeover?: boolean; requireAssignedBot?: boolean },
): Promise<ComputerRef> {
  await retireComputer(deps, computerId, mode, context, onProgress, options);
  return provisionComputer(deps, computerId, context, controlHolder, onProgress);
}

function isCancellation(error: unknown, signal: AbortSignal) {
  return (
    error === signal.reason ||
    isAbortError(error) ||
    (error instanceof Error && error.message === "command aborted")
  );
}
