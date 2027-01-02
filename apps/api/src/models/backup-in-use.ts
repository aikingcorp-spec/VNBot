import type { BackupInUse } from "@rakazo/contracts";
import { BackupInUseSchema } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";

/** Only the person's own runs count: another member's run uses that member's connections. */
export async function backupInUse(
  prisma: PrismaClient,
  scope: { userId: string; botId: string },
): Promise<BackupInUse | null> {
  const run = await prisma.run.findFirst({
    where: { ...scope, modelId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { modelProvider: true, modelId: true, backupReason: true },
  });
  return (
    BackupInUseSchema.safeParse({
      provider: run?.modelProvider,
      modelId: run?.modelId,
      reason: run?.backupReason,
    }).data ?? null
  );
}
