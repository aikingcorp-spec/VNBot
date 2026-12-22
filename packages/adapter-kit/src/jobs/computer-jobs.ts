import type { BackgroundJob, BackgroundJobPayloads } from "../background-jobs.js";
import type { UnreferencedMachine } from "../computers.js";

export function computerSleepJobKey(computerId: string): string {
  return `computer.sleep:${computerId}`;
}

export function computerControlExpireJobKey(computerId: string, leaseId?: string): string {
  return leaseId
    ? `computer.control-expire:${computerId}:${leaseId}`
    : `computer.control-expire:${computerId}`;
}

export function computerSleepJob(computerId: string, availableAt: Date): BackgroundJob {
  return {
    name: "computer.sleep",
    payload: { computerId },
    availableAt,
    replaceKey: computerSleepJobKey(computerId),
  };
}

export function idleTrialComputerJob(computerId: string, availableAt: Date): BackgroundJob {
  return {
    name: "computer.idle-trial-cleanup",
    payload: { computerId },
    availableAt,
    replaceKey: `computer.idle-trial-cleanup:${computerId}`,
    maxAttempts: 10,
  };
}

/** Independent of idle checks, so activity cannot postpone a paid deadline. */
export function computerAllowanceCheckJob(computerId: string, availableAt?: Date): BackgroundJob {
  return {
    name: "computer.sleep",
    payload: { computerId, allowanceDeadline: true },
    availableAt,
    replaceKey: availableAt
      ? `computer.allowance:${computerId}:${availableAt.getTime()}`
      : `computer.allowance-start:${computerId}`,
  };
}

export function computerControlExpireJob(
  computerId: string,
  leaseId: string,
  availableAt: Date,
): BackgroundJob {
  return {
    name: "computer.control-expire",
    payload: { computerId, leaseId },
    availableAt,
    replaceKey: computerControlExpireJobKey(computerId, leaseId),
  };
}

export function machineCleanupJobKey(provider: string, machineId: string): string {
  return `computer.machine-cleanup:${JSON.stringify([provider, machineId])}`;
}

/**
 * The queue's backoff spreads these tries over almost three days, which outlasts a long provider
 * outage; the last one to fail reports the machine.
 */
export const MACHINE_CLEANUP_MAX_ATTEMPTS = 20;

/** The record of one machine no stored computer points at: its delete, due at `availableAt`. */
export function machineCleanupJob(machine: UnreferencedMachine, availableAt: Date): BackgroundJob {
  return {
    name: "computer.machine-cleanup",
    payload: machine,
    availableAt,
    replaceKey: machineCleanupJobKey(machine.provider, machine.machineId),
    maxAttempts: MACHINE_CLEANUP_MAX_ATTEMPTS,
  };
}

export function memberComputerCleanupJobKey(computerId: string): string {
  return `computer.member-cleanup:${computerId}`;
}

/**
 * Deletes a retired member computer with its machine and home: due at `availableAt` as the
 * backup to the cleanup right after the retirement commits, or now after that cleanup failed.
 */
export function memberComputerCleanupJob(
  payload: BackgroundJobPayloads["computer.member-cleanup"],
  availableAt?: Date,
): BackgroundJob {
  return {
    name: "computer.member-cleanup",
    payload,
    ...(availableAt ? { availableAt } : {}),
    replaceKey: memberComputerCleanupJobKey(payload.computerId),
    maxAttempts: MACHINE_CLEANUP_MAX_ATTEMPTS,
  };
}
