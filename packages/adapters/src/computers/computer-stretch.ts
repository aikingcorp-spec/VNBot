import type { ComputerRef } from "@rakazo/adapter-kit";
import type { ComputerSize } from "@rakazo/contracts";
import type { Prisma } from "@rakazo/db";
import { sandboxKindCapabilities } from "./sandbox/sandbox-kind-capabilities.js";

/** When the stretch a computer is now in began, and the size to meter it at if it is new. */
export function computerStretch(
  existing: {
    state: string;
    runningSince: Date | null;
    runningSize: string | null;
    runningSizeConfirmed: boolean;
  },
  ref: ComputerRef,
  {
    replacement,
    observedStopped,
    creditStartSize,
  }: { replacement: boolean; observedStopped: boolean; creditStartSize?: ComputerSize },
) {
  // A confirmed size change proves a credit-metered computer resumed even if its status probe
  // failed. Legacy metering needs a separate observation that the provider stopped it.
  const meterActualSize = creditStartSize !== undefined;
  const resized =
    ref.size &&
    ref.size !== existing.runningSize &&
    ((meterActualSize && existing.runningSizeConfirmed) ||
      (observedStopped && existing.runningSize));
  const continued =
    existing.state === "running" &&
    existing.runningSince &&
    !ref.started &&
    !replacement &&
    !(meterActualSize && observedStopped) &&
    !resized;
  const runningSince = continued
    ? existing.runningSince!
    : new Date(
        meterActualSize && existing.runningSince
          ? Math.max(Date.now(), existing.runningSince.getTime() + 1)
          : Date.now(),
      );
  // Confirming a provisional rate changes the original stretch, including its elapsed usage.
  const correctedSize =
    continued && meterActualSize && existing.runningSizeConfirmed === false ? ref.size : undefined;
  const usageSize =
    ref.size ??
    creditStartSize ??
    (sandboxKindCapabilities(ref.kind).sizedUsage ? "standard" : null);
  const sizing: {
    runningSize?: string | null;
    runningSizeSince?: Date;
    runningSizeConfirmed?: boolean;
  } =
    correctedSize || (!continued && usageSize)
      ? {
          runningSize: correctedSize ?? usageSize,
          runningSizeSince: runningSince,
          ...((meterActualSize || existing.runningSizeConfirmed === false) && {
            runningSizeConfirmed: !meterActualSize || ref.size !== undefined,
          }),
        }
      : {};
  return { runningSince, sizing, correctedSize };
}

/** Records the confirmed size on the open usage entry of this boot. */
export async function correctOpenComputerRunSize(
  tx: Prisma.TransactionClient,
  computer: {
    id: string;
    spaceId: string;
    userId: string;
    kind: string;
    providerRef: string | null;
  },
  startedAt: Date,
  size: ComputerSize,
) {
  // The first usage write may have failed or still be in flight when this boot is reused.
  await tx.computerRun.createMany({
    data: {
      computerId: computer.id,
      spaceId: computer.spaceId,
      userId: computer.userId,
      kind: computer.kind,
      providerRef: computer.providerRef,
      size,
      startedAt,
    },
    skipDuplicates: true,
  });
  await tx.computerRun.updateMany({
    where: { computerId: computer.id, startedAt, endedAt: null },
    data: { size },
  });
}
