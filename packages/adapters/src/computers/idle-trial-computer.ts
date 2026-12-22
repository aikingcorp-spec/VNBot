import type { PrismaClient } from "@rakazo/db";
import { sandboxKindCapabilities } from "./sandbox/sandbox-kind-capabilities.js";

export async function recordTrialComputerInteraction(
  prisma: PrismaClient,
  computer: { homeKey: string; kind: string; providerRef: string | null },
): Promise<void> {
  if (!computer.providerRef || !sandboxKindCapabilities(computer.kind).tracksHomeBackup) return;
  // Keep the lifecycle stamp separate from the use reported by the holder.
  await prisma.$executeRaw`
    UPDATE computers
    SET "lastInteractionAt" = GREATEST("lastInteractionAt", ${new Date()})
    WHERE "homeKey" = ${computer.homeKey}
      AND kind = ${computer.kind}
      AND "providerRef" = ${computer.providerRef}
      AND state = 'running'`;
}
