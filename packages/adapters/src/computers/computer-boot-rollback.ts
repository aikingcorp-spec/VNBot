import type { AdapterContext, ComputerRef, SandboxProvider } from "@rakazo/adapter-kit";
import { anySignal, deadlineSignal } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";
import { keepBootClaim } from "./computer-execution-lease.js";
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
    } else {
      // Nothing on a damaged computer can be read, so only the provider's last good copy is left.
      if (isSandboxDamagedError(cause)) {
        await sandbox.stop(computer, cleanupContext, { discardUnsaved: true });
      } else {
        await sandbox.stop(computer, cleanupContext, { keepUnsaved: true });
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
