import {
  AI_CONSENT_REQUIRED,
  AI_DISCLOSURE_VERSION,
  creditOfferingFromConnectionId,
  modelRoleConnectionId,
} from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { appliedModelRole } from "@rakazo/db";
import { aiRecipient } from "./ai-consent.js";

type Scope = { userId: string; spaceId: string };

/** Recipient consent alone never authorizes spending credits or changing funding sources. */
export async function assertBackupChoice(
  prisma: PrismaClient,
  scope: Scope,
  provider: string,
  modelId: string,
  connectionId?: string,
) {
  const own = await appliedModelRole(prisma, scope, "main");
  if (
    !own.backups.some(
      (choice) =>
        choice.provider === provider &&
        choice.modelId === modelId &&
        modelRoleConnectionId(choice) === connectionId,
    )
  )
    throw new Error(AI_CONSENT_REQUIRED);
  if (!creditOfferingFromConnectionId(connectionId)) return;
  const recipient = aiRecipient({ provider, use: "model" });
  if (
    !recipient ||
    !(await prisma.aiDataDecision.findFirst({
      where: {
        userId: scope.userId,
        spaceId: scope.spaceId,
        version: AI_DISCLOSURE_VERSION,
        recipientKey: recipient.key,
        decision: "ALLOWED",
      },
      select: { recipientKey: true },
    }))
  )
    throw new Error(AI_CONSENT_REQUIRED);
}
