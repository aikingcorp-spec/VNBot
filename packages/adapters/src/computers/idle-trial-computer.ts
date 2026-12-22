import type { JobPublisher } from "@rakazo/adapter-kit";
import { prepaidConfig } from "@rakazo/contracts/commerce-config.server";
import type { PrismaClient } from "@rakazo/db";
import { runAsSystem } from "@rakazo/db";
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

/**
 * A portable checkpoint omits workspace entries and is taken before the provider stops the guest.
 * Commands, desktop or terminal sessions, previews, and file transfers can still touch the guest
 * after the export. An archive and a later state read cannot establish a complete stopped backup.
 * A trial in the idle cleanup policy keeps its original disk even after a portable save succeeds.
 */
export async function trialStopNeedsOriginalDisk(
  deps: { prisma: PrismaClient; jobs: JobPublisher },
  computer: { id: string; kind: string; providerRef: string | null; ownConnection: boolean },
): Promise<boolean> {
  const kind = sandboxKindCapabilities(computer.kind);
  const hosted = process.env.VNBOT_HOSTED_ACCOUNT_SERVICES?.trim();
  if (
    !computer.providerRef ||
    computer.ownConnection ||
    !kind.tracksHomeBackup ||
    kind.runsOnUserMachine ||
    !deps.jobs.durableTransactions ||
    !hosted ||
    !/^1+$/.test(hosted) ||
    process.env.RAKAZO_DESKTOP_STACK_TOKEN ||
    prepaidConfig()?.trial.idleMachineDays === undefined
  ) {
    return false;
  }

  const eligible = await runAsSystem("check the prepaid trial computer before stopping", () =>
    deps.prisma.computer.findFirst({
      where: {
        id: computer.id,
        providerRef: computer.providerRef,
        kind: computer.kind,
        ownConnection: false,
        homeDiskId: null,
        homeDiskMountTokenId: null,
        space: {
          deletingAt: null,
          organization: {
            billing: {
              prepaid: true,
              paidAt: null,
              status: "trialing",
              trialEndsAt: { not: null },
            },
            billingOrders: { none: { OR: [{ paidAt: { not: null } }, { status: "paid" }] } },
          },
        },
      },
      select: { id: true },
    }),
  );
  return eligible !== null;
}
