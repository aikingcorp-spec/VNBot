import type { AdapterContext, ComputerRef, SandboxProvider } from "@rakazo/adapter-kit";
import { abortableDelay, anySignal, deadlineSignal } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { BOOT_CLAIM_STALE_MS, ComputerBusyError } from "./computer-execution-lease.js";
import { isSandboxDamagedError } from "./sandbox/sandbox-errors.js";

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
  const renewing = keepRollbackClaim(renew, finished.signal, lost);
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

async function keepRollbackClaim(
  renew: () => Promise<boolean>,
  finished: AbortSignal,
  lost: AbortController,
) {
  try {
    while (!finished.aborted) {
      await abortableDelay(BOOT_CLAIM_STALE_MS / 5, finished);
      if (finished.aborted) return;
      // A stalled database must not leave provider calls running on an expired stamp.
      const expire = () => lost.abort(new ComputerBusyError());
      const timer = setTimeout(expire, BOOT_CLAIM_STALE_MS / 4);
      try {
        if (!(await renew())) expire();
      } finally {
        clearTimeout(timer);
      }
      if (lost.signal.aborted) return;
    }
  } catch (error) {
    lost.abort(error);
  }
}
