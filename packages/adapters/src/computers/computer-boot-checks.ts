import type { AdapterContext, ComputerRef, SandboxProvider } from "@rakazo/adapter-kit";
import { SandboxUnavailableError } from "@rakazo/adapter-kit";
import { COMPUTER_PLAN_SIZE_UNAVAILABLE } from "@rakazo/contracts";
import { ClientError, deadlineSignal, pollUntil, retry, withAbort } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { ObjectAgentHomeStore, unwrapObjectAgentHomeStore } from "../storage/home-object-store.js";
import { RemoteDiskAgentHomeStore } from "../storage/home-remote-disk.js";
import { BOOT_CLAIM_STALE_MS, withBootClaimRenewal } from "./computer-execution-lease.js";
import type { ComputerLifecycleDeps } from "./computer-replacement.js";
import { sandboxKindCapabilities } from "./sandbox/sandbox-kind-capabilities.js";

export class ComputerSizeUnknownError extends SandboxUnavailableError {}

export class ComputerPlanSizeUnavailableError extends ClientError {
  constructor() {
    super("SERVICE_UNAVAILABLE", COMPUTER_PLAN_SIZE_UNAVAILABLE, "COMPUTER_PLAN_SIZE_UNAVAILABLE");
  }
}

const BOOT_WAIT_LOOKS = 41;
const BOOT_WAIT_MS = 250;
const RUNNING_CHECK_RETRY_MS = [250, 750];

/**
 * Whether the provider confirms this reference is running. A status it still cannot read after
 * short retries is not a confirmation, so the caller reconnects as it did before the check.
 */
export async function confirmedRunning(
  sandbox: SandboxProvider,
  ref: ComputerRef,
  context: AdapterContext,
): Promise<boolean | undefined> {
  try {
    return await retry(
      async () => {
        const running = await sandbox.isRunning?.(ref, { ...context, forExecution: true });
        // Some status reads ignore the signal and answer after the run was cancelled.
        context.signal.throwIfAborted();
        return running;
      },
      {
        attempts: RUNNING_CHECK_RETRY_MS.length + 1,
        delayMs: RUNNING_CHECK_RETRY_MS,
        signal: context.signal,
      },
    );
  } catch (error) {
    context.signal.throwIfAborted();
    getLogger().warn("computer.running_check", { provider: ref.kind, error });
    return undefined;
  }
}

export async function readComputerSize(
  sandbox: SandboxProvider,
  ref: ComputerRef,
  context: AdapterContext,
  attempts: number,
) {
  if (!sandbox.readComputerSize) return undefined;
  const size = await bestEffort(
    "confirm running computer size",
    retry(
      async () => {
        context.signal.throwIfAborted();
        const signal = deadlineSignal(2_000, context.signal);
        const actual = await withAbort(
          sandbox.readComputerSize!(ref, { ...context, signal }),
          signal,
        );
        if (!actual) throw new Error("Provider did not report the running computer size");
        return actual;
      },
      { attempts, delayMs: 100, signal: context.signal },
    ),
  );
  context.signal.throwIfAborted();
  return size;
}

export async function waitForComputerReady(
  prisma: PrismaClient,
  computerId: string,
  context: AdapterContext,
) {
  context.signal.throwIfAborted();
  const read = () => prisma.computer.findUniqueOrThrow({ where: { id: computerId } });
  let looks = 0;
  return pollUntil(
    async () => {
      const current = await read();
      looks += 1;
      const moving = current.state === "booting" || current.state === "suspending";
      return moving && looks < BOOT_WAIT_LOOKS ? undefined : current;
    },
    {
      intervalMs: BOOT_WAIT_MS,
      timeoutMs: Number.POSITIVE_INFINITY, // Only the look count limits slow database reads.
      signal: context.signal,
      onTimeout: read,
    },
  );
}

/**
 * The owner's time zone and app language for the computer's clock and browser, so pages see the
 * account's instead of the server's. Unknown, or unreadable, leaves the provider's defaults: a
 * computer still starts without them.
 */
export async function computerOwnerLocale(
  prisma: PrismaClient,
  userId: string,
): Promise<{ timezone?: string; language?: string }> {
  try {
    const owner = await prisma.user.findUnique({
      where: { id: userId },
      select: { timezone: true, locale: true },
    });
    return {
      ...(owner?.timezone ? { timezone: owner.timezone } : {}),
      ...(owner?.locale ? { language: owner.locale } : {}),
    };
  } catch (error) {
    getLogger().warn("computer.owner_locale_unavailable", { error });
    return {};
  }
}

export function createBootClaimWriter(
  prisma: PrismaClient,
  bootClaim: { id: string; state: "booting"; updatedAt: Date },
  context: AdapterContext,
  busy: (reason: string) => Error,
) {
  let bootClaimWrite = Promise.resolve();
  // Claim renewals and restore-pending marks both fence on bootClaim.updatedAt; serialize them so
  // a provider callback cannot race a renewal advancing the stamp.
  const serializeBootClaim = <T>(write: () => Promise<T>): Promise<T> => {
    const next = bootClaimWrite.then(write, write);
    bootClaimWrite = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };
  const renewBootClaim = () =>
    serializeBootClaim(async () => {
      const updatedAt = new Date(Math.max(Date.now(), bootClaim.updatedAt.getTime() + 1));
      const renewed = await prisma.computer.updateMany({
        where: { ...bootClaim },
        data: { updatedAt },
      });
      if (!renewed.count || Date.now() - updatedAt.getTime() >= BOOT_CLAIM_STALE_MS / 2)
        return false;
      bootClaim.updatedAt = updatedAt;
      return true;
    });
  const whileHoldingBootClaim = <T>(
    lostReason: string,
    work: (signal: AbortSignal) => Promise<T>,
  ) =>
    withBootClaimRenewal(
      renewBootClaim,
      () => bootClaim.updatedAt,
      context.signal,
      () => busy(lostReason),
      work,
    );
  return { serializeBootClaim, renewBootClaim, whileHoldingBootClaim };
}

export async function hydrateComputerHome(
  deps: ComputerLifecycleDeps,
  existing: { homeKey: string; kind: string },
  reconnecting: boolean,
  context: AdapterContext,
) {
  // A computer that mounts the server's home boots on the object store's cached copy, so that
  // copy must hold the stored revision before provision. The kind is the one provision will
  // produce; any other computer downloads the revision only if a replacement restores it below.
  // Only the reconnect of a computer that mounts it may find its live copy there.
  const cache = deps.home instanceof ObjectAgentHomeStore ? deps.home : undefined;
  const remoteDisk = deps.home instanceof RemoteDiskAgentHomeStore ? deps.home : undefined;
  const objectCache = unwrapObjectAgentHomeStore(deps.home);
  await objectCache?.forgetMissingCache(existing.homeKey);
  const hydrated =
    (cache !== undefined || remoteDisk !== undefined) &&
    sandboxKindCapabilities(
      (await deps.sandbox.provisionKind?.(existing.homeKey, context)) ?? deps.sandbox.describe().id,
    ).serverHomeMount === "always";
  if (hydrated) {
    const mount =
      reconnecting && sandboxKindCapabilities(existing.kind).serverHomeMount === "always"
        ? "reconnect"
        : "fresh";
    if (cache) await cache.hydrate(existing.homeKey, { mount });
    else if (remoteDisk) await remoteDisk.hydrate(existing.homeKey, context, { mount });
  }
  return { cache, remoteDisk, hydrated };
}
