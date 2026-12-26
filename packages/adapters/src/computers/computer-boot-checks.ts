import type { AdapterContext, ComputerRef, SandboxProvider } from "@rakazo/adapter-kit";
import { anySignal, deadlineSignal, pollUntil, retry, withAbort } from "@rakazo/core";
import type { PrismaClient } from "@rakazo/db";
import { bestEffort, getLogger } from "@rakazo/logging";
import { BOOT_CLAIM_STALE_MS, keepBootClaim } from "./computer-execution-lease.js";

const BOOT_WAIT_LOOKS = 41;
const BOOT_WAIT_MS = 250;
const SUSPEND_WAIT_MS = 500;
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
 * The row once a live suspend has finished or turned back, or null when its claim is abandoned
 * first. Writes that leave the claim in place, such as recording a save's revision or renewing
 * control, also move updatedAt, so only a state change ends the wait.
 */
export async function waitForSuspendToSettle(
  prisma: PrismaClient,
  suspending: { id: string; updatedAt: Date },
  context: AdapterContext,
) {
  return pollUntil(
    async () => {
      const current = await prisma.computer.findUniqueOrThrow({ where: { id: suspending.id } });
      return current.state === "suspending" ? undefined : current;
    },
    {
      intervalMs: SUSPEND_WAIT_MS,
      timeoutMs: suspending.updatedAt.getTime() + BOOT_CLAIM_STALE_MS - Date.now(),
      signal: context.signal,
      onTimeout: () => null,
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

export async function withRestoreClaim(
  renew: () => Promise<boolean>,
  context: AdapterContext,
  restore: (active: AdapterContext) => Promise<void>,
) {
  const finished = new AbortController();
  const lost = new AbortController();
  const renewing = keepBootClaim(renew, finished.signal, lost);
  try {
    await restore({ ...context, signal: anySignal([context.signal, lost.signal]) });
  } finally {
    finished.abort();
    await renewing;
  }
  lost.signal.throwIfAborted();
}
