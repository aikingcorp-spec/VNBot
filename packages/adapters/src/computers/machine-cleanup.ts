import type {
  BackgroundJobAttempt,
  JobPublisher,
  SandboxProvider,
  UnreferencedMachine,
  UnreferencedMachineRecords,
} from "@rakazo/adapter-kit";
import { machineCleanupJob, machineCleanupJobKey } from "@rakazo/adapter-kit";
import type { Prisma, PrismaClient } from "@rakazo/db";
import { hasLiveForeignRunLease, runAsSystem } from "@rakazo/db";
import { getLogger } from "@rakazo/logging";
import { heldByNobodyElse, isAbandonedLifecycleClaim } from "./computer-execution-lease.js";

export const bootFields = {
  id: true,
  state: true,
  updatedAt: true,
  scope: true,
  userId: true,
  memberBotId: true,
  providerRef: true,
  kind: true,
} satisfies Prisma.ComputerSelect;

/** Fence out late activation. A stored disk goes through the normal save and pause, never deletion. */
export async function releaseAbandonedBoot(
  prisma: Prisma.TransactionClient,
  computer: Prisma.ComputerGetPayload<{ select: typeof bootFields }>,
) {
  if (
    !isAbandonedLifecycleClaim(computer.updatedAt) ||
    (await hasLiveForeignRunLease(prisma, computer))
  )
    return false;
  const { count } = await prisma.computer.updateMany({
    where: {
      id: computer.id,
      state: "booting",
      updatedAt: computer.updatedAt,
      maintenanceId: null,
      providerRef: computer.providerRef,
      kind: computer.kind,
      ...heldByNobodyElse(null),
    },
    data: { state: "error", pausePending: !!computer.providerRef },
  });
  return count === 1;
}

/** One try's provider budget; the queue's backoff spaces the tries. */
const ATTEMPT_MS = 30_000;
const STARTING = "A start that may keep this machine is still in progress";

/** Keeps each record as its keyed cleanup job, whose payload is the record. */
export function machineCleanupRecords(
  jobs: Pick<JobPublisher, "enqueue" | "cancel">,
): UnreferencedMachineRecords {
  return {
    record: (machine, deleteAt) => jobs.enqueue(machineCleanupJob(machine, deleteAt)),
    clear: (machine) => jobs.cancel(machineCleanupJobKey(machine.provider, machine.machineId)),
  };
}

/**
 * The cleanup job, which runs only for a record nothing removed: a start that stores the machine
 * removes its record in that write. It finishes once the machine is gone or a stored computer
 * points at it, and rejects otherwise so the queue tries again; the last try to fail reports the
 * machine.
 */
export async function retryMachineCleanup(
  deps: { prisma: PrismaClient; sandbox: SandboxProvider },
  machine: UnreferencedMachine,
  attempt?: BackgroundJobAttempt,
): Promise<void> {
  try {
    await deleteUnlessKept(deps, machine);
  } catch (error) {
    if (attempt && attempt.number >= attempt.max)
      getLogger().error("sandbox.cleanup_exhausted", error, {
        provider: machine.provider,
        machineId: machine.machineId,
      });
    throw error;
  }
}

async function deleteUnlessKept(
  deps: { prisma: PrismaClient; sandbox: SandboxProvider },
  machine: UnreferencedMachine,
): Promise<void> {
  const { provider, machineId, homeKey } = machine;
  const [holders, devHolder] = await runAsSystem(
    "check whether a computer or dev sandbox keeps a provider machine",
    () =>
      Promise.all([
        deps.prisma.computer.findMany({
          where: {
            OR: [
              { kind: provider, providerRef: machineId },
              ...(homeKey ? [{ homeKey, state: "booting" }] : []),
            ],
          },
          select: bootFields,
        }),
        deps.prisma.devSandbox?.findFirst({
          where: { kind: provider, providerRef: machineId, state: { not: "deleted" } },
          select: { id: true },
        }) ?? null,
      ]),
  );
  for (const holder of holders) {
    if (holder.state !== "booting") continue;
    // A stored reference may hold the only copy of a workspace. The sweeper handles that case.
    if (
      holder.providerRef ||
      !(await runAsSystem("release an abandoned computer start", () =>
        releaseAbandonedBoot(deps.prisma, holder),
      ))
    )
      throw new Error(STARTING);
    // Check ownership again after releasing the claim, including any intervening start.
    return deleteUnlessKept(deps, machine);
  }
  if (holders.length > 0 || devHolder) return;
  if (!deps.sandbox.deleteMachine)
    throw new Error("This computer provider cannot delete a machine by its id");
  await deps.sandbox.deleteMachine(machine, AbortSignal.timeout(ATTEMPT_MS));
}
