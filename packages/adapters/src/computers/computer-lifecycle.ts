import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import type { AdapterContext, ComputerRef } from "@rakazo/adapter-kit";
import {
  computerAllowanceCheckJob,
  computerControlExpireJobKey,
  machineCleanupJobKey,
  SandboxAllowanceUsedError,
  SandboxProviderAccountError,
  SandboxRateLimitError,
  SandboxSizeUnavailableError,
  SandboxUnavailableError,
  SandboxUnresponsiveError,
} from "@rakazo/adapter-kit";
import type { ComputerSize } from "@rakazo/contracts";
import { ComputerSizeSchema, TRIAL_COMPUTER_OVERLOADED } from "@rakazo/contracts";
import { anySignal, ClientError, isAbortError, stoppedComputer } from "@rakazo/core";
import { parseScreenLeaseId } from "@rakazo/core/node/screen-lease";
import type { Prisma } from "@rakazo/db";
import {
  checkComputerActivation,
  claimComputerBoot,
  computerServesBot,
  parseComputerMode,
  planComputerStart,
  recordComputerRunStart,
} from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { configureComputerBrowser } from "../browser/computer-browser-install.js";
import { LocalAgentHomeStore, resolveAgentHomePath } from "../storage/home.js";
import {
  ComputerPlanSizeUnavailableError,
  ComputerSizeUnknownError,
  computerOwnerLocale,
  confirmedRunning,
  hydrateComputerHome,
  readComputerSize,
  waitForComputerReady,
} from "./computer-boot-checks.js";
import {
  createBootClaim,
  keepBootClaim,
  recordSizeRefusal,
  rollbackProvisionedComputer,
} from "./computer-boot-rollback.js";
import { retainSaveLimitOnResume } from "./computer-disk.js";
import {
  BOOT_CLAIM_STALE_MS,
  ComputerBusyError,
  hasLiveForeignRunLease,
  heldByNobodyElse,
  isAbandonedLifecycleClaim,
  isLiveSuspending,
  waitForSuspendToSettle,
} from "./computer-execution-lease.js";
import {
  ComputerRecoveryRequiredError,
  claimAutoRecovery,
  damageRecovery,
  failedProvision,
  needsOriginalDisk,
  needsWorkspaceRestore,
  pendingComputerCreate,
  provisionRollback,
  readComputerDiskState,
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
  homeIsMounted,
  removeDeletedBotWorkspaces,
  restoreComputerWorkspace,
} from "./computer-workspace.js";
import {
  checkActivationAllowance,
  computerAllowance,
  scheduleAllowanceDeadlines,
} from "./sandbox/sandbox-allowance.js";
import {
  isSandboxDamagedError,
  isSandboxGoneError,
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
export { ComputerRecoveryRequiredError, recoverAbandonedBoot } from "./computer-recovery.js";
export {
  type ComputerReplaceMode,
  ComputerSpaceDeletingError,
  rollbackSuspension,
} from "./computer-replacement.js";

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
  const timings = { providerReadyMs: 0, preparationMs: 0, restoreMs: 0 };
  const prepare = async (ref: ComputerRef) => {
    const start = performance.now();
    try {
      await deps.sandbox.prepare(ref, context);
    } finally {
      timings.preparationMs += Math.round(performance.now() - start);
    }
  };
  const log = getLogger().child({ "computer.id": computerId, "run.id": context.runId });
  const logProvisioned = (ref: ComputerRef, operation: "create" | "resume" | "reuse") =>
    log.info("computer.provisioned", {
      provider: ref.kind,
      operation,
      durationMs: Math.round(performance.now() - started),
      ...timings,
    });
  let existing = await deps.prisma.computer.findUniqueOrThrow({ where: { id: computerId } });
  if (existing.scopeKey?.startsWith("inactive:"))
    throw new ClientError("CONFLICT", "Máy bot thuộc chế độ cũ.", "COMPUTER_MODE_INACTIVE");
  await deps.sandbox.assertProvisionAllowed?.(existing.homeKey, context);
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
  if (
    !pendingRevoke &&
    existing.state === "running" &&
    existing.providerRef &&
    !existing.restorePending &&
    deps.sandbox.isRunning
  ) {
    let ref: ComputerRef = {
      ...toComputerRef(existing),
      ownConnection: existing.ownConnection,
      startSize: size,
      trial,
    };
    const checking = performance.now();
    const running = await confirmedRunning(deps.sandbox, ref, context);
    timings.providerReadyMs += performance.now() - checking;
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
          lastForegroundAt: new Date(),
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
  const reclaimStamp = existing.state === "booting" ? existing.updatedAt : null;
  const bootClaimIsStale = isAbandonedLifecycleClaim(reclaimStamp);
  const bootLease = context.screenLeaseId ? parseScreenLeaseId(context.screenLeaseId) : null;
  // Team runs can heartbeat while waiting to use the computer. Its execution leases, not
  // those worker leases, identify who may still be provisioning it.
  const usesTeamBootLease = existing.scope === "team" && bootLease !== null;
  const suspendStamp = existing.state === "suspending" ? existing.updatedAt : null;
  const suspendClaimIsStale = suspendStamp !== null && isAbandonedLifecycleClaim(suspendStamp);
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
  let resumeOnly = needsOriginalDisk(existing);
  if (resumeOnly && startKind !== existing.kind) throw new ComputerRecoveryRequiredError();
  // Team recovery uses the execution lease fence in the conditional claim below.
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
  if (existing.state === "booting" && reclaimStamp === null) {
    throw busy("boot_by_other");
  }
  if (reclaimStamp !== null && existing.state === "running") {
    throw busy("started_by_other");
  }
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
  const previousRef = {
    providerRef: existing.providerRef,
    kind: existing.kind,
    savedDiskRef: existing.savedDiskRef,
  };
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
  // A reclaim must advance the stamp even when both callers read in the same millisecond.
  const observedStamp = reclaimStamp ?? suspendStamp ?? existing.updatedAt;
  const claimStamp = new Date(Math.max(Date.now(), observedStamp.getTime() + 1));
  const claimed = await claimComputerBoot(deps.prisma, plan, {
    where: {
      id: computerId,
      ...claimWhere,
      ...(pendingRevoke && { controlLeaseId: pendingRevoke, controlLeaseExpiresAt: new Date(0) }),
      // A start this one reclaims from may have marked its new machine since it was read.
      pendingCreateKey: existing.pendingCreateKey,
      restorePending: existing.restorePending,
      restoreRetryAt: existing.restoreRetryAt,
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
  const bootClaim = createBootClaim(deps.prisma, {
    id: computerId,
    state: "booting",
    updatedAt: claimStamp,
    ...previousRef,
    maintenanceId: existing.maintenanceId ?? null,
  });
  // Manual starts have no run heartbeat. Renew their claim through slow provider calls and
  // preparation, then join the last renewal before activation or rollback uses its stamp.
  const prepared = new AbortController();
  const lost = new AbortController();
  const bootContext = { ...context, signal: anySignal([context.signal, lost.signal]) };
  const renewing = keepBootClaim(bootClaim.renewStatus, prepared.signal, lost);
  const refreshDiskState = async () => {
    if (existing.providerRef)
      existing = { ...existing, ...(await readComputerDiskState(deps.prisma, computerId)) };
  };
  // A start that died may have left an empty machine or an older disk under the stored reference.
  let mayBeReplacement =
    reclaimStamp !== null &&
    !resumeOnly &&
    !sandboxKindCapabilities(existing.kind).refNamesLatestDisk;
  let provisioned: ComputerRef | undefined;
  let recoverySpent = false;
  let incomplete = mayBeReplacement;
  let browserSetupPending = false;
  const workspaceRestore = { inProgress: false };
  try {
    if (refusedRunning) {
      provisioned = refusedRunning;
      throw refusedRunning.size
        ? new ComputerPlanSizeUnavailableError()
        : new ComputerSizeUnknownError();
    }
    await refreshDiskState();
    resumeOnly = needsOriginalDisk(existing);
    if (resumeOnly && startKind !== existing.kind) throw new ComputerRecoveryRequiredError();
    mayBeReplacement =
      reclaimStamp !== null &&
      !resumeOnly &&
      !sandboxKindCapabilities(existing.kind).refNamesLatestDisk;
    incomplete = mayBeReplacement;
    const { cache, remoteDisk, hydrated } = await hydrateComputerHome(
      deps,
      existing,
      reconnecting,
      context,
    );
    await mkdir(homePath, { recursive: true });
    await onProgress?.("recreating");
    const owner = await computerOwnerLocale(deps.prisma, existing.userId);
    const markBoot = (
      data:
        | { restorePending: true }
        | Pick<typeof existing, "pendingCreateKey" | "pendingCreateTemplate">,
    ) =>
      bootClaim.serialize(async (where) => {
        const claim = await deps.prisma.computer.updateMany({
          where,
          data: { ...data, updatedAt: where.updatedAt },
        });
        if (claim.count !== 1) throw busy("boot_claim_lost");
      });
    const creation = pendingComputerCreate(existing, markBoot);
    const markIncomplete = () => {
      incomplete = true;
      return markBoot({ restorePending: true });
    };
    const provisionAt = (
      startSize: ComputerSize | undefined,
      useTrial = trial,
      provisionContext = context,
    ) =>
      getLogger().withContext(
        { "computer.id": computerId, "run.id": context.runId, previousState: existing.state },
        () =>
          deps.sandbox.provision(
            {
              botId: existing.homeKey,
              homePath,
              beginCreate: creation.begin,
              providerRef: existing.providerRef ?? undefined,
              providerKind: existing.kind,
              ...(resumeOnly && { resumeOnly }),
              savedAt:
                existing.homeRevision === "empty"
                  ? undefined
                  : (existing.homeRevisionAt ?? undefined),
              ...(!resumeOnly &&
              !reconnecting &&
              existing.providerRef &&
              existing.homeRevisionAt &&
              !existing.restoreRetryAt &&
              deps.home instanceof LocalAgentHomeStore &&
              !remoteDisk
                ? { beginWorkspaceRestore: markIncomplete }
                : {}),
              size: startSize,
              ...(plan && { plan }),
              ...(useTrial ? { trial: true } : {}),
              ...owner,
            },
            provisionContext,
          ),
      );
    const requestMachine = async (provisionContext: AdapterContext) => {
      const start = performance.now();
      try {
        if (restoreTag)
          return await restoreDisk(deps, existing, trial ? "small" : size, restoreTag);
        return await provisionAt(size, trial, provisionContext);
      } catch (error) {
        if (restoreTag || trial || !(error instanceof SandboxSizeUnavailableError)) throw error;
        log.warn("computer.size_unavailable", { size, reason: error.reason });
        return await provisionAt(undefined, false, provisionContext);
      } finally {
        timings.providerReadyMs += performance.now() - start;
      }
    };
    const provision = async () => {
      const machine = await requestMachine(bootContext).catch((error) => {
        if (resumeOnly && isSandboxGoneError(error)) throw new ComputerRecoveryRequiredError();
        throw error;
      });
      lost.signal.throwIfAborted();
      // A slow provider may have returned the same guest a successor has already resumed.
      if (isAbandonedLifecycleClaim(bootClaim.current().updatedAt) && !(await bootClaim.renew()))
        throw busy("boot_claim_lost");
      await creation.finish();
      return machine;
    };
    // Mark a replacement before using it so the next boot can recover an interrupted restore.
    const markReplacement = async (next: ComputerRef) => {
      const same = next.kind === existing.kind && next.providerRef === existing.providerRef;
      const freshReplacement = !same || next.fresh;
      if (freshReplacement) await refreshDiskState();
      if (resumeOnly || (freshReplacement && needsOriginalDisk(existing))) {
        if (!same || (next.fresh && !(await homeIsMounted(deps.home, deps.sandbox, next, context))))
          throw new ComputerRecoveryRequiredError();
        return;
      }
      if (!restoreTag && (mayBeReplacement || (same && next.fresh))) await markIncomplete();
    };
    const setUp = async (current: ComputerRef) => {
      await prepare(current);
      lost.signal.throwIfAborted();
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
          : incomplete || needsWorkspaceRestore(existing, current));
      if (restores) {
        await onProgress?.("restoring");
        // A multi-gigabyte restore can outlive the initial boot claim.
        lost.signal.throwIfAborted();
        workspaceRestore.inProgress = true;
        const restoreStarted = performance.now();
        try {
          await getLogger().withContext(
            { "computer.id": computerId, "run.id": context.runId },
            () =>
              restoreComputerWorkspace(
                deps.home,
                deps.sandbox,
                existing.homeKey,
                current,
                bootContext,
              ),
          );
          workspaceRestore.inProgress = false;
        } finally {
          timings.restoreMs += Math.round(performance.now() - restoreStarted);
        }
        lost.signal.throwIfAborted();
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
        !(await bootClaim.serialize((where) =>
          claimAutoRecovery(deps.prisma, existing, where.updatedAt),
        ))
      ) {
        recoverySpent = true;
        throw error;
      }
      // Stopping keeps the provider's last good copy of a system that can no longer run anything,
      // and starting again resumes it, or replaces it from the saved workspace when that is newer.
      log.warn("computer.auto_recover", { provider: ref.kind, step: "stop", error });
      try {
        if (recovery === "destroy")
          await deps.sandbox.destroy(ref, context, { discardUnsaved: true });
        else await deps.sandbox.stop(ref, context, { discardUnsaved: true });
        ref = await provisionChecked();
        replacement = await setUp(ref);
      } catch (failure) {
        log.warn("computer.auto_recover", { provider: ref.kind, step: "failed", error: failure });
        recoverySpent = isSandboxDamagedError(failure);
        throw failure;
      }
      log.warn("computer.auto_recover", {
        provider: ref.kind,
        step: "recovered",
        operation: ref.fresh ? "replaced" : "resumed",
      });
    }
    const startedComputer = !reconnecting || replacement || ref.started === true;
    const applyBrowser =
      (startedComputer || observedStopped) && (browser || existing.hasOptionalBrowser);
    if (applyBrowser) {
      browserSetupPending = true;
      const remaining =
        bootClaim.current().updatedAt.getTime() + BOOT_CLAIM_STALE_MS - Date.now() - 30_000;
      await configureComputerBrowser(deps.sandbox, ref, browser, context, remaining);
      browserSetupPending = false;
    }
    if (existing.scope === "team" && startedComputer) {
      await removeDeletedBotWorkspaces(deps, ref, existing.spaceId, context).catch((error) => {
        if (context.signal.aborted && isCancellation(error, context.signal)) return;
        getLogger().error("team bot folder cleanup", error);
      });
    }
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
    let stillActiveControl = hasActiveComputerControl(existing);
    const activated = await deps.prisma.$transaction(async (tx) => {
      if (await exceedsPlanSize(ref, tx)) throw new ComputerPlanSizeUnavailableError();
      // Another Space may have taken the slot while the provider outlived the boot claim.
      await checkComputerActivation(tx, computerId, plan, Boolean(allowance?.prepaidEndsAt));
      if (allowance?.prepaidEndsAt)
        await checkActivationAllowance(tx, deps.sandbox, existing.spaceId, ref);
      if (!reconnecting && !stillActiveControl && existing.controlLeaseId && !pendingRevoke) {
        const current = await tx.computer.findUnique?.({
          where: { id: computerId },
          select: { controlHolder: true, controlLeaseId: true, controlLeaseExpiresAt: true },
        });
        stillActiveControl = Boolean(current && hasActiveComputerControl(current));
      }
      const stored = await tx.computer.updateMany({
        where: {
          ...bootClaim.current(),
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
          restoreRetryAt: null,
          lastForegroundAt: new Date(),
          ...(runningSince !== existing.runningSince ? { awakeUntil: null } : {}),
          ...(replacement && existing.homeBackupPendingAt && { homeBackupPendingAt: null }),
          ...(existing.pendingHomeFiles?.length && { pendingHomeFiles: [] }),
          ...(restoreTag && { savedDiskRef: null }),
          ...(sandboxKindCapabilities(ref.kind).tracksHomeBackup && {
            homeBackupPendingAt: runningSince,
            ...(!existing.maintenanceId && { lastInteractionAt: runningSince }),
          }),
          ...(existing.pausePending && { pausePending: false }),
          runningSince,
          ...sizing,
          // Leave active control columns untouched so a mid-boot release is not overwritten.
          ...((!reconnecting || pendingRevoke) && !stillActiveControl
            ? {
                controlHolder,
                controlLeaseId: null,
                controlUserId: null,
                controlLeaseExpiresAt: null,
                controlBotId: null,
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
        if (!replacement) await retainSaveLimitOnResume(tx, existing);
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
    if ((!reconnecting || pendingRevoke) && !stillActiveControl) {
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
      ...timings,
      provider: existing.kind,
      durationMs: Math.round(performance.now() - started),
      // A refused provider account reads the same whether it is the deployment's or the
      // person's own, and only one of the two is the operator's to fix.
      ...(error instanceof SandboxProviderAccountError ? { ownAccount: error.ownAccount } : {}),
      error,
    });
    if (
      !restoreTag &&
      provisioned &&
      (error instanceof ComputerPlanSizeUnavailableError ||
        error instanceof ComputerSizeUnknownError)
    ) {
      await recordSizeRefusal(deps, bootClaim, existing, provisioned, context, error, {
        observedStopped,
        incomplete,
      });
      throw error;
    }
    const restoreFailed = !restoreTag && workspaceRestore.inProgress && !context.signal.aborted;
    const restoreExhausted = restoreFailed && !!existing.restoreRetryAt;
    const damaged = restoreExhausted || (recoverySpent && isSandboxDamagedError(error));
    const recoveryRequired = error instanceof ComputerRecoveryRequiredError;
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
    const rollback = provisionRollback(provisioned, keepLive, damaged || recoveryRequired);
    // Fence the provider side effects too. A stale failure must never stop the new owner's
    // guest, and a claim near expiry needs time to finish cleanup before another boot.
    if (rollback && !(await bootClaim.renew())) throw error;
    const rollbackError = rollback
      ? await rollbackProvisionedComputer(
          deps.sandbox,
          rollback,
          context,
          error,
          retainForRetry,
          bootClaim.renew,
        )
      : undefined;
    const { kept, releaseControl, data } = failedProvision(existing, {
      provisioned,
      reconnecting: keepLive,
      pendingRevoke: Boolean(pendingRevoke),
      incomplete,
      damaged,
      recoveryRequired,
      unsafeStop: isSandboxUnsafeStopError(error) || isSandboxUnsafeStopError(rollbackError),
      rollbackFailed: Boolean(rollbackError),
      retainForRetry,
      error,
    });
    // Recovery may keep the original disk in place without adopting a new reference.
    const resumedOriginal =
      rollback &&
      !rollback.fresh &&
      rollback.kind === existing.kind &&
      rollback.providerRef === existing.providerRef;
    const pendingPause =
      !restoreTag && (kept || resumedOriginal) && rollbackError && data.state === "error";
    let recordedFailure = false;
    try {
      await deps.prisma.$transaction(async (tx) => {
        const recorded = await tx.computer.updateMany({
          where: bootClaim.current(),
          data: restoreTag
            ? stoppedComputer({ machine: "gone", control: "keep" })
            : {
                ...data,
                ...(pendingPause ? { pausePending: true, runningSince: null } : {}),
                restoreRetryAt: restoreFailed && !restoreExhausted ? new Date() : undefined,
              },
        });
        recordedFailure = recorded.count === 1;
        if (pendingPause && recordedFailure)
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
    if (recordedFailure && releaseControl)
      await bestEffort(
        "teaching recording of a damaged computer",
        endTeachingWithLease(deps, existing.spaceId, existing.controlLeaseId),
      );
    if (recordedFailure && restoreExhausted) throw new ComputerRecoveryRequiredError();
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
