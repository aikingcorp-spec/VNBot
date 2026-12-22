import type {
  AdapterContext,
  BackgroundJobPayloads,
  ComputerRef,
  JobPublisher,
  SandboxProvider,
} from "@rakazo/adapter-kit";
import { machineCleanupJob } from "@rakazo/adapter-kit";
import type { ComputerSize } from "@rakazo/contracts";
import { stoppedComputer } from "@rakazo/core";
import type { Computer, PrismaClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";
import { ComputerRecoveryRequiredError } from "./computer-recovery.js";
import type { ComputerLifecycleDeps } from "./computer-replacement.js";

type DiskCleanup = BackgroundJobPayloads["computer.disk-cleanup"];
export const IDLE_CLAIM = "idle-trial:";
const CREATION_GRACE_MS = 30 * 60_000;

/** Before creating a resource, record its unique name in case its ID never reaches us. */
export function diskBackup(payload: Exclude<DiskCleanup, { snapshotId: string }>) {
  return {
    name: "computer.disk-cleanup" as const,
    payload,
    replaceKey: `computer.disk-backup:${"saveName" in payload ? payload.saveName : payload.restoreTag}`,
    availableAt: new Date(Date.now() + CREATION_GRACE_MS),
  };
}

export async function retryDiskCleanup(
  deps: { prisma: PrismaClient; jobs: JobPublisher; sandbox: SandboxProvider },
  payload: DiskCleanup,
) {
  return runAsSystem("remove unused computer disks", async () => {
    const { provider } = payload;
    const disks = await deps.sandbox.diskSnapshots?.(provider);
    if (!disks) throw new Error("Disk provider unavailable");
    if ("restoreTag" in payload) {
      // No machine ID may have reached the worker. Fence an abandoned start before
      // handing its machines to normal cleanup, which otherwise waits for boot forever.
      await deps.prisma.computer.updateMany({
        where: {
          homeKey: payload.homeKey,
          kind: provider,
          state: "booting",
          savedDiskRef: { not: null },
          updatedAt: { lte: new Date(Date.now() - CREATION_GRACE_MS) },
          executionLeases: { none: { expiresAt: { gt: new Date() } } },
        },
        data: stoppedComputer({ machine: "gone", control: "keep" }),
      });
      for (const machineId of await disks.findRestores(payload.restoreTag)) {
        const machine = { provider, machineId, homeKey: payload.homeKey };
        await deps.jobs.enqueue(machineCleanupJob(machine, new Date()));
      }
      return;
    }
    const ids =
      "snapshotId" in payload
        ? [payload.snapshotId]
        : await disks.findSaves(payload.source, payload.saveName);
    for (const id of ids) {
      const holder = await deps.prisma.computer.findFirst({
        where: {
          kind: provider,
          OR: [
            { savedDiskRef: id },
            { pendingDiskRef: id },
            ...("saveName" in payload ? [{ maintenanceId: IDLE_CLAIM + payload.saveName }] : []),
          ],
        },
        select: { savedDiskRef: true, pendingDiskRef: true },
      });
      if (holder?.savedDiskRef === id || holder?.pendingDiskRef === id) continue;
      if (holder) throw new Error("Disk save still in progress");
      await disks.remove(id);
    }
  });
}

export async function restoreDisk(
  deps: ComputerLifecycleDeps,
  computer: Computer,
  size: ComputerSize,
  tag: string,
): Promise<ComputerRef> {
  const disks = await deps.sandbox.diskSnapshots?.(computer.kind);
  if (!disks || !computer.savedDiskRef || !deps.jobs.durableTransactions)
    throw new ComputerRecoveryRequiredError();
  await deps.jobs.enqueue(
    diskBackup({ provider: computer.kind, homeKey: computer.homeKey, restoreTag: tag }),
  );
  return disks.restore(computer.savedDiskRef, tag, computer.homeKey, size);
}

/** Apply just the imports made while asleep. Replaying the whole home would undo guest edits. */
export async function applyHomeImports(
  deps: ComputerLifecycleDeps,
  computer: Computer,
  ref: ComputerRef,
  context: AdapterContext,
) {
  for (const path of new Set(computer.pendingHomeFiles)) {
    const content = await deps.home.readFile(computer.homeKey, path, context);
    await deps.sandbox.writeFile(ref, { path, content: Buffer.from(content, "utf8") }, context);
  }
}
